"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Circle, ClipboardList, FileText, History, Trophy, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { inputCls } from "@/components/ui/modal";
import { PrimaryButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { ReportCard } from "@/components/reports/report-summary";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraftFields } from "@/lib/drafts";
import { cn, formatDate, initials } from "@/lib/utils";
import { shortDate } from "@/lib/report-format";
import type { MeetingAnswers, MeetingPerson, MeetingRosterRow } from "@/types";

/** A <video> showing a stream (muted for your own camera). */
export function VideoBox({ stream, muted, mirror, label, className, children }: {
  stream: MediaStream | null; muted?: boolean; mirror?: boolean; label?: string; className?: string; children?: React.ReactNode;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (v && v.srcObject !== stream) { v.srcObject = stream; if (stream) v.play().catch(() => {}); }
  }, [stream]);
  return (
    <div className={cn("relative overflow-hidden rounded-2xl bg-[#16161a]", className)}>
      <video ref={ref} autoPlay playsInline muted={muted} className={cn("h-full w-full object-cover", mirror && "-scale-x-100")} />
      {label && <span className="absolute bottom-2 left-2 max-w-[85%] truncate rounded-full bg-black/60 px-2.5 py-0.5 text-xs font-medium text-white">{label}</span>}
      {children}
    </div>
  );
}

/** Yes2Broker first, then each Sole Selling project, then Other. */
export function groupOrder(a: string, b: string) {
  const rank = (g: string) => (g === "Yes2Broker" ? 0 : g === "Other" ? 2 : 1);
  return rank(a) - rank(b) || a.localeCompare(b);
}

/** Joined / not joined, by group. Click a name to fill their answers. */
export function RosterWindow({ roster, onPick, selected }: { roster: MeetingRosterRow[]; onPick: (id: string) => void; selected?: string | null }) {
  const groups = Array.from(new Set(roster.flatMap((r) => r.groups))).sort(groupOrder);
  // Expected = working today, or joined anyway (on a day off).
  const expected = (r: MeetingRosterRow) => !r.off || r.joined;
  const working = roster.filter(expected);
  return (
    <div className="space-y-3" data-roster>
      <p className="text-sm text-ink-muted"><b className="text-ink">{working.filter((r) => r.joined).length}</b> of {working.length} joined</p>
      {groups.map((g) => {
        const people = roster.filter((r) => r.groups.includes(g));
        const inRoom = people.filter((r) => r.joined), out = people.filter((r) => !r.joined);
        return (
          <div key={g} className="rounded-2xl border border-surface-border bg-white p-3" data-group={g}>
            <p className="flex items-center justify-between text-sm font-semibold text-ink">{g}<span className="text-xs font-medium text-ink-muted">{inRoom.length}/{people.filter(expected).length} joined</span></p>
            {[{ title: "Joined", list: inRoom }, { title: "Not joined", list: out }].map(({ title, list }) => list.length > 0 && (
              <div key={title} className="mt-2">
                <p className="text-[11px] font-medium text-ink-faint">{title}</p>
                <ul className="mt-0.5">
                  {list.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => onPick(r.id)} data-person={r.name} data-joined={r.joined ? "" : undefined}
                        className={cn("flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-surface", selected === r.id && "bg-brand-soft")}>
                        <Circle className={cn("h-2.5 w-2.5 shrink-0", r.joined ? "fill-status-success text-status-success" : "fill-surface-border text-surface-border")} />
                        <span className="min-w-0 flex-1 truncate text-ink">{r.name}</span>
                        {r.off && !r.joined && <span className="text-xs text-ink-faint">{r.off}</span>}
                        {r.answered && <Check className="h-4 w-4 text-status-success" aria-label="Answers saved" />}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

const Q: [keyof MeetingAnswers, string][] = [
  ["visits_today", "Visits scheduled today"], ["builder_meeting", "Builder / other meeting"],
  ["lead_quality", "Lead check"], ["suggestion", "Suggestion"], ["requirements", "Requirements"], ["remarks", "Remarks"],
];

/** A day's meeting answers as a card, in the same style as the Daily Report image. */
export function MeetingCard({ name, date, a }: { name: string; date: string | null; a: MeetingAnswers | null }) {
  if (!a || !date) return <p className="px-1 py-2 text-sm text-ink-faint">No earlier meeting answers.</p>;
  return (
    <div className="overflow-hidden rounded-xl border border-surface-border bg-white" data-meeting-card>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-medium text-white">{initials(name)}</span>
        <div className="min-w-0"><p className="truncate text-sm font-semibold text-ink">{name}</p><p className="text-xs text-ink-muted">Morning meeting · {formatDate(date, { weekday: true })}</p></div>
      </div>
      <table className="w-full text-sm">
        <thead><tr className="bg-ink text-left text-xs text-white"><th className="px-3 py-2 font-medium">Question</th><th className="px-3 py-2 font-medium">Answer</th></tr></thead>
        <tbody>
          {Q.map(([k, label]) => {
            const v = k === "lead_quality" ? [a.lead_quality, a.lead_note].filter(Boolean).join(" · ") : a[k];
            return (
              <tr key={k} className="border-t border-surface-border align-top">
                <td className="w-[38%] px-3 py-2 text-ink-muted">{label}</td>
                <td className="whitespace-pre-wrap break-words px-3 py-2 font-medium text-ink">{v === null || v === "" || v === undefined ? "-" : String(v)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Section({ icon: Icon, title, sub, children, open: start = true, name }: { icon: typeof FileText; title: string; sub?: string; children: React.ReactNode; open?: boolean; name: string }) {
  const [open, setOpen] = useState(start);
  return (
    <section className="rounded-2xl bg-white shadow-card" data-section={name}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-12 w-full items-center gap-2 px-4 text-left">
        <Icon className="h-4 w-4 text-brand" />
        <span className="flex-1 text-sm font-semibold text-ink">{title}{sub && <span className="ml-1.5 font-normal text-ink-muted">{sub}</span>}</span>
        <ChevronDown className={cn("h-4 w-4 text-ink-muted transition-transform", !open && "-rotate-90")} />
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
}

function PrevReport({ id }: { id: string }) {
  const q = useApi(() => api.meetingReport(id), [id]);
  if (q.error) return <p className="text-sm text-status-danger">{q.error}</p>;
  if (!q.data) return <Skeleton className="h-72" />;
  return <div className="overflow-hidden rounded-xl border border-surface-border" data-prev-report-card><ReportCard report={q.data} /></div>;
}

/**
 * The left side panel: questions for one person, their previous day report and their
 * previous meeting. Collapses to a thin bar; stays inside the full-screen area.
 */
export function PersonSidebar({ employeeId, date, collapsed, onCollapse, onClose, onSaved }: {
  employeeId: string; date: string; collapsed: boolean; onCollapse: (c: boolean) => void; onClose: () => void; onSaved?: () => void;
}) {
  const q = useApi(() => api.meetingPerson(employeeId, date), [employeeId, date]);
  const p = q.data;
  if (collapsed) {
    return (
      <aside className="flex shrink-0 flex-row items-center gap-2 rounded-2xl bg-white p-2 shadow-card lg:w-14 lg:flex-col" data-sidebar="collapsed">
        <button type="button" onClick={() => onCollapse(false)} aria-label="Open side panel" title="Open side panel" className="flex h-10 w-10 items-center justify-center rounded-xl hover:bg-surface"><PanelLeftOpen className="h-5 w-5" /></button>
        {p && <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-xs font-medium text-white" title={p.name}>{initials(p.name)}</span>}
        <span className="text-sm text-ink-muted lg:hidden">{p?.name}</span>
      </aside>
    );
  }
  return (
    <aside className="w-full shrink-0 space-y-3 lg:sticky lg:top-3 lg:max-h-[calc(100vh-1.5rem)] lg:w-[400px] lg:overflow-y-auto lg:pr-1" data-sidebar="open" aria-label="Person details">
      <div className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2.5 shadow-card">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-medium text-white">{p ? initials(p.name) : ""}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink" data-sidebar-name>{p?.name ?? "Loading…"}</p>
          <p className="truncate text-xs text-ink-muted">{p ? `${p.groups.join(", ")} · ${formatDate(date, { weekday: true })}` : ""}</p>
        </div>
        <button type="button" onClick={() => onCollapse(true)} aria-label="Collapse side panel" title="Collapse" className="flex h-10 w-10 items-center justify-center rounded-xl text-ink-muted hover:bg-surface"><PanelLeftClose className="h-5 w-5" /></button>
        <button type="button" onClick={onClose} aria-label="Close side panel" title="Close" className="flex h-10 w-10 items-center justify-center rounded-xl text-ink-muted hover:bg-surface"><X className="h-5 w-5" /></button>
      </div>
      {!p ? <Skeleton className="h-96" /> : (
        <>
          <Section icon={ClipboardList} title="Questions" name="questions">
            <AnswerForm key={`${p.id}:${p.date}`} p={p} onSaved={() => { q.reload(); onSaved?.(); }} />
          </Section>
          <Section icon={FileText} title="Previous day report" sub={p.prevReportDate ? formatDate(p.prevReportDate, { weekday: true }) : undefined} name="prev-report">
            {!p.prevReports.length ? <p className="px-1 py-2 text-sm text-ink-faint">No report before this day.</p>
              : <div className="space-y-3">{p.prevReports.map((r) => <PrevReport key={r.id} id={r.id} />)}</div>}
          </Section>
          <Section icon={History} title="Previous meeting" sub={p.prevMeetingDate ? formatDate(p.prevMeetingDate, { weekday: true }) : undefined} name="prev-meeting">
            <MeetingCard name={p.name} date={p.prevMeetingDate} a={p.prevAnswers} />
          </Section>
        </>
      )}
    </aside>
  );
}

const num = (n: number | undefined | null) => (n == null ? "-" : n);

/** One report as a strip of numbers + who visited / is scheduled (one line each). */
function ReportStrip({ r }: { r: MeetingPerson["prevReports"][number] }) {
  const [full, setFull] = useState(false);
  const gold = r.tokens > 0;
  const stats: [string, number, boolean?][] = [
    ["Leads", r.leads], ["Calls", r.calls], ["Talks", r.positive], ["Sched.", r.scheduled], ["Done", r.done],
    ...(r.walkIn ? [["Walk-in", r.walkIn] as [string, number]] : []), ["Tokens", r.tokens, true],
  ];
  const visits = (r.visits ?? []).map((v) => v.client).join(", ");
  const sched = (r.scheduledList ?? []).map((v) => `${v.client} (${shortDate(v.rescheduleDate ?? v.date)})`).join(", ");
  return (
    <div className={cn("rounded-xl border p-2", gold ? "border-[#e9c46a] bg-[#fffaf0]" : "border-surface-border bg-white")} data-prev-report-strip>
      <div className="mb-1.5 flex items-center gap-1.5 text-xs">
        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{r.title}</span>
        {gold && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#b7791f] to-[#d69e2e] px-2 py-0.5 text-[10px] font-bold text-white" data-token-band><Trophy className="h-3 w-3" />{r.tokens} token{r.tokens === 1 ? "" : "s"}</span>}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(2.4rem,1fr))] gap-1">
        {stats.map(([label, v, tok]) => (
          <div key={label} className={cn("rounded-lg px-1 py-1 text-center", tok && v > 0 ? "bg-[#fdf1d2]" : "bg-surface")}>
            <p className={cn("text-base font-bold leading-tight tabular-nums", tok && v > 0 ? "text-[#8a5a12]" : "text-ink")}>{num(v)}</p>
            <p className="text-[10px] leading-tight text-ink-muted">{label}</p>
          </div>
        ))}
      </div>
      {(visits || sched) && (
        <div className="mt-1.5 space-y-0.5 text-[11px] leading-snug">
          {visits && <p className="truncate text-ink" title={visits}><span className="text-ink-muted">Visited: </span>{visits}</p>}
          {sched && <p className="truncate text-ink" title={sched}><span className="text-ink-muted">Scheduled: </span>{sched}</p>}
        </div>
      )}
      <button type="button" onClick={() => setFull(!full)} className="mt-1 text-[11px] font-medium text-brand hover:underline">{full ? "Hide full report" : "Full report"}</button>
      {full && <div className="mt-1.5"><PrevReport id={r.id} /></div>}
    </div>
  );
}

/** The previous meeting's answers in a few lines; tap a line to read all of it. */
function MeetingStrip({ a }: { a: MeetingAnswers }) {
  const [open, setOpen] = useState<string | null>(null);
  const lines: [string, string][] = ([["Builder / other", a.builder_meeting], ["Suggestion", a.suggestion], ["Requirements", a.requirements], ["Remarks", a.remarks]] as [string, string][]).filter(([, v]) => v);
  return (
    <div className="space-y-1" data-meeting-card>
      <div className="flex flex-wrap gap-1 text-[11px]">
        <span className="rounded-full bg-surface px-2 py-0.5 font-medium text-ink">Visits {num(a.visits_today)}</span>
        {a.lead_quality && <span className={cn("rounded-full px-2 py-0.5 font-semibold", a.lead_quality === "Good" ? "bg-status-success/15 text-status-success" : a.lead_quality === "Poor" ? "bg-status-danger/15 text-status-danger" : "bg-ink/10 text-ink")}>Leads {a.lead_quality}</span>}
        {a.lead_note && <span className="max-w-full truncate rounded-full bg-surface px-2 py-0.5 text-ink-muted" title={a.lead_note}>{a.lead_note}</span>}
      </div>
      {lines.map(([label, v]) => (
        <button key={label} type="button" onClick={() => setOpen(open === label ? null : label)} className="block w-full text-left text-[11px] leading-snug" title={v}>
          <span className={cn("block text-ink", open === label ? "whitespace-pre-wrap break-words" : "truncate")}><span className="text-ink-muted">{label}: </span>{v}</span>
        </button>
      ))}
      {!lines.length && !a.lead_quality && <p className="text-[11px] text-ink-faint">Nothing else noted.</p>}
    </div>
  );
}

/** Previous day report + previous meeting, together in one small card. */
export function PrevDayCard({ p }: { p: MeetingPerson }) {
  return (
    <section className="space-y-2.5 rounded-2xl bg-white p-3 shadow-card" data-prev-day>
      <div>
        <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted" data-section="prev-report">
          <FileText className="h-3.5 w-3.5 text-brand" />Previous day report{p.prevReportDate && <span className="font-normal normal-case tracking-normal">· {formatDate(p.prevReportDate, { weekday: true })}</span>}
        </p>
        {!p.prevReports.length ? <p className="text-xs text-ink-faint">No report before this day.</p>
          : <div className="space-y-1.5">{p.prevReports.map((r) => <ReportStrip key={r.id} r={r} />)}</div>}
      </div>
      <div className="border-t border-surface-border pt-2.5">
        <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted" data-section="prev-meeting">
          <History className="h-3.5 w-3.5 text-brand" />Previous meeting{p.prevMeetingDate && <span className="font-normal normal-case tracking-normal">· {formatDate(p.prevMeetingDate, { weekday: true })}</span>}
        </p>
        {p.prevAnswers ? <MeetingStrip a={p.prevAnswers} /> : <p className="text-xs text-ink-faint">No earlier meeting answers.</p>}
      </div>
    </section>
  );
}

/** For everyone in the meeting: their own previous day report and previous meeting. */
export function MyPrevDay({ employeeId, date }: { employeeId: string; date: string }) {
  const q = useApi(() => api.meetingPerson(employeeId, date), [employeeId, date]);
  if (q.error) return <p className="text-xs text-status-danger">{q.error}</p>;
  if (!q.data) return <Skeleton className="h-48" />;
  return <PrevDayCard p={q.data} />;
}

/**
 * The meeting room's middle column: one person's previous day report, previous meeting
 * and today's questions (no frame; the room lays it out).
 */
export function PersonDetails({ employeeId, date, onSaved, actions }: { employeeId: string; date: string; onSaved?: () => void; actions?: React.ReactNode }) {
  const q = useApi(() => api.meetingPerson(employeeId, date), [employeeId, date]);
  const p = q.data;
  return (
    <div className="space-y-3" data-sidebar="open" aria-label="Person details">
      <div className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2.5 shadow-card">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-medium text-white">{p ? initials(p.name) : ""}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink" data-sidebar-name>{p?.name ?? "Loading…"}</p>
          <p className="truncate text-xs text-ink-muted">{p ? `${p.groups.join(", ")} · ${formatDate(date, { weekday: true })}` : ""}</p>
        </div>
        {actions}
      </div>
      {!p ? <Skeleton className="h-96" /> : (
        <>
          <PrevDayCard p={p} />
          <section className="rounded-2xl bg-white px-3 pt-3 shadow-card" data-section="questions">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink"><ClipboardList className="h-4 w-4 text-brand" />Today&apos;s questions</p>
            <AnswerForm key={`${p.id}:${p.date}`} p={p} onSaved={() => { q.reload(); onSaved?.(); }} />
          </section>
        </>
      )}
    </div>
  );
}

const LEADS = ["Good", "Average", "Poor"] as const;

function AnswerForm({ p, onSaved }: { p: MeetingPerson; onSaved: () => void }) {
  const toast = useToast();
  const a = p.answers;
  const fresh = () => ({
    visits: a?.visits_today != null ? String(a.visits_today) : String(p.visitsDue), builder: a?.builder_meeting ?? "", lead: a?.lead_quality ?? "",
    leadNote: a?.lead_note ?? "", suggestion: a?.suggestion ?? "", requirements: a?.requirements ?? "", remarks: a?.remarks ?? "",
  });
  const f0 = fresh();
  const [visits, setVisits] = useState(f0.visits);
  const [builder, setBuilder] = useState(f0.builder);
  const [lead, setLead] = useState(f0.lead);
  const [leadNote, setLeadNote] = useState(f0.leadNote);
  const [suggestion, setSuggestion] = useState(f0.suggestion);
  const [requirements, setRequirements] = useState(f0.requirements);
  const [remarks, setRemarks] = useState(f0.remarks);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(a?.updated_at ?? null);
  const draft = useDraftFields(`meeting:${p.date}:${p.id}`, {
    visits: [visits, setVisits], builder: [builder, setBuilder], lead: [lead, setLead], leadNote: [leadNote, setLeadNote],
    suggestion: [suggestion, setSuggestion], requirements: [requirements, setRequirements], remarks: [remarks, setRemarks],
  }, { fresh });
  const save = async () => {
    setSaving(true);
    try {
      await api.meetingAnswerSave(p.date, p.id, { visitsToday: visits, builderMeeting: builder, leadQuality: lead, leadNote, suggestion, requirements, remarks });
      draft.clear(); setSavedAt(new Date().toISOString()); toast(`Saved for ${p.name}.`); onSaved();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  // Compact: short labels, boxes that grow with the text (Chrome / Android), Save always in view.
  const area = (value: string, set: (v: string) => void, label: string, aria: string) => (
    <label className="block"><span className="mb-0.5 block text-[11px] font-medium text-ink-muted">{label}</span>
      <textarea rows={1} value={value} onChange={(e) => set(e.target.value)} aria-label={aria} maxLength={2000}
        className={cn(inputCls, "max-h-36 min-h-10 resize-none py-2 [field-sizing:content]")} /></label>
  );
  return (
    <DraftForm draft={draft} className="space-y-2.5">
      <div className="flex items-end gap-2">
        <label className="block w-24 shrink-0"><span className="mb-0.5 block text-[11px] font-medium text-ink-muted">Visits today</span>
          <input type="number" min={0} inputMode="numeric" value={visits} onChange={(e) => setVisits(e.target.value)} aria-label="Visits scheduled today" title={`${p.visitsDue} due today in their reports`} className={cn(inputCls, "min-h-10 py-2")} /></label>
        <div className="min-w-0 flex-1"><span className="mb-0.5 block text-[11px] font-medium text-ink-muted">Lead check</span>
          {/* Buttons, not a dropdown: a dropdown's list would open outside the full-screen area. */}
          <div className="flex gap-1" role="radiogroup" aria-label="Lead quality">
            {LEADS.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={lead === l} onClick={() => setLead(lead === l ? "" : l)}
                className={cn("min-h-10 flex-1 rounded-xl border px-1 text-xs font-semibold transition-colors", lead === l
                  ? l === "Good" ? "border-status-success bg-status-success text-white" : l === "Poor" ? "border-status-danger bg-status-danger text-white" : "border-ink bg-ink text-white"
                  : "border-surface-border bg-white text-ink hover:bg-surface")}>{l}</button>
            ))}
          </div></div>
      </div>
      <p className="-mt-1 text-[11px] text-ink-faint">{p.visitsDue} visit{p.visitsDue === 1 ? "" : "s"} due today in their reports.</p>
      <input value={leadNote} onChange={(e) => setLeadNote(e.target.value)} aria-label="Lead check note" placeholder="Lead note (optional)" maxLength={2000} className={cn(inputCls, "min-h-10 py-2")} />
      {area(builder, setBuilder, "Builder / other meeting (not site visits)", "Meeting with a builder or anything except site visits")}
      {area(suggestion, setSuggestion, "Suggestion", "Suggestion to help us grow faster")}
      {area(requirements, setRequirements, "Requirements", "Requirements (to make work easier and more efficient)")}
      {area(remarks, setRemarks, "Remarks", "Remarks")}
      <div className="sticky bottom-0 -mx-3 flex items-center gap-3 border-t border-surface-border bg-white px-3 pb-1 pt-2">
        <PrimaryButton onClick={save} disabled={saving} className="flex-1 justify-center">{saving ? "Saving…" : "Save answers"}</PrimaryButton>
        {savedAt && <p className="flex shrink-0 items-center gap-1 text-xs text-status-success" data-answers-saved><Check className="h-3.5 w-3.5" />Saved {new Date(savedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</p>}
      </div>
    </DraftForm>
  );
}
