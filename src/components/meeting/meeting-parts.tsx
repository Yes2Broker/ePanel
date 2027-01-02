"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ClipboardList, FileText, History, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { inputCls } from "@/components/ui/modal";
import { PrimaryButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { ReportCard } from "@/components/reports/report-summary";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraftFields } from "@/lib/drafts";
import { cn, formatDate, initials } from "@/lib/utils";
import type { MeetingAnswers, MeetingPerson } from "@/types";

/** Yes2Broker first, then each Sole Selling project, then Other. */
export function groupOrder(a: string, b: string) {
  const rank = (g: string) => (g === "Yes2Broker" ? 0 : g === "Other" ? 2 : 1);
  return rank(a) - rank(b) || a.localeCompare(b);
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
          {!p.short && <Section icon={FileText} title="Previous day report" sub={p.prevReportDate ? formatDate(p.prevReportDate, { weekday: true }) : undefined} name="prev-report">
            {!p.prevReports.length ? <p className="px-1 py-2 text-sm text-ink-faint">No report before this day.</p>
              : <div className="space-y-3">{p.prevReports.map((r) => <PrevReport key={r.id} id={r.id} />)}</div>}
          </Section>}
          <Section icon={History} title="Previous meeting" sub={p.prevMeetingDate ? formatDate(p.prevMeetingDate, { weekday: true }) : undefined} name="prev-meeting">
            <MeetingCard name={p.name} date={p.prevMeetingDate} a={p.prevAnswers} />
          </Section>
        </>
      )}
    </aside>
  );
}

const LEADS = ["Good", "Average", "Poor"] as const;

/** Inputs on the meeting room's black theme. */

export function AnswerForm({ p, onSaved }: { p: MeetingPerson; onSaved: () => void }) {
  const ic = inputCls;
  const lbl = "text-ink-muted";
  const toast = useToast();
  const a = p.answers;
  const fresh = () => ({
    visits: a?.visits_today != null ? String(a.visits_today) : String(p.visitsDue), builder: a?.builder_meeting ?? "", lead: a?.lead_quality ?? "",
    leadNote: a?.lead_note ?? "", suggestion: a?.suggestion ?? "", requirements: a?.requirements ?? "", remarks: a?.remarks ?? "",
    expected: p.expected != null ? String(p.expected) : "",
  });
  const f0 = fresh();
  const [visits, setVisits] = useState(f0.visits);
  const [builder, setBuilder] = useState(f0.builder);
  const [lead, setLead] = useState(f0.lead);
  const [leadNote, setLeadNote] = useState(f0.leadNote);
  const [suggestion, setSuggestion] = useState(f0.suggestion);
  const [requirements, setRequirements] = useState(f0.requirements);
  const [remarks, setRemarks] = useState(f0.remarks);
  const [expected, setExpected] = useState(f0.expected);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(a?.updated_at ?? null);
  const draft = useDraftFields(`meeting:${p.date}:${p.id}`, {
    visits: [visits, setVisits], builder: [builder, setBuilder], lead: [lead, setLead], leadNote: [leadNote, setLeadNote],
    suggestion: [suggestion, setSuggestion], requirements: [requirements, setRequirements], remarks: [remarks, setRemarks],
    expected: [expected, setExpected],
  }, { fresh });
  const save = async () => {
    const exp = expected.trim();
    if (!p.short && exp && !/^\d{1,3}$/.test(exp)) return toast("Expected closures must be a whole number (0 to 999).", "error");
    setSaving(true);
    try {
      // Expected closures: saved only when changed; it stays for the month.
      if (!p.short && exp !== f0.expected) await api.meetingExpectedSet(p.date, p.id, exp ? Number(exp) : null);
      await api.meetingAnswerSave(p.date, p.id, { visitsToday: p.short ? "" : visits, builderMeeting: builder, leadQuality: lead, leadNote, suggestion, requirements, remarks });
      draft.clear(); setSavedAt(new Date().toISOString()); toast(`Saved for ${p.name}.`); onSaved();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  // Ctrl+Enter (Cmd+Enter on Mac) saves, even while typing in a box.
  const saveRef = useRef(save); saveRef.current = save;
  const busy = useRef(false); busy.current = saving;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !busy.current) { e.preventDefault(); void saveRef.current(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Compact: short labels, boxes that grow with the text (Chrome / Android), Save always in view.
  const area = (value: string, set: (v: string) => void, label: string, aria: string) => (
    <label className="block"><span className={cn("mb-0.5 block text-[11px] font-medium", lbl)}>{label}</span>
      <textarea rows={1} value={value} onChange={(e) => set(e.target.value)} aria-label={aria} maxLength={2000}
        className={cn(ic, "max-h-36 min-h-10 resize-none py-2 [field-sizing:content]")} /></label>
  );
  const saveBar = (
    // Stays in view above the phone / narrow-window bottom bar.
    <div className="sticky bottom-[var(--nav-h,0px)] -mx-3 flex items-center gap-3 rounded-b-2xl border-t border-surface-border bg-white px-3 pb-3 pt-2 md:bottom-0">
      <PrimaryButton onClick={save} disabled={saving} title="Ctrl+Enter" className="flex-1 justify-center">{saving ? "Saving…" : p.short ? "Save remarks" : "Save answers"}</PrimaryButton>
      {savedAt && <p className="flex shrink-0 items-center gap-1 text-xs text-status-success" data-answers-saved><Check className="h-3.5 w-3.5" />Saved {new Date(savedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</p>}
    </div>
  );
  // Short form (owner, tech): only what was said, as Remarks.
  if (p.short) return (
    <DraftForm draft={draft} className="space-y-2.5">
      <label className="block"><span className={cn("mb-0.5 block text-[11px] font-medium", lbl)}>What {p.name.split(" ")[0]} said / remarks</span>
        <textarea rows={4} value={remarks} onChange={(e) => setRemarks(e.target.value)} aria-label="Remarks" maxLength={2000}
          className={cn(ic, "max-h-72 min-h-24 resize-none py-2 [field-sizing:content]")} /></label>
      {saveBar}
    </DraftForm>
  );
  return (
    <DraftForm draft={draft} className="space-y-2.5">
      <div className="flex flex-wrap items-end gap-2">
        <label className="block w-24 shrink-0"><span className={cn("mb-0.5 block text-[11px] font-medium", lbl)}>Visits today</span>
          <input type="number" min={0} inputMode="numeric" value={visits} onChange={(e) => setVisits(e.target.value)} aria-label="Visits scheduled today" title={`${p.visitsDue} due today in their reports`} className={cn(ic, "min-h-10 py-2")} /></label>
        <label className="block w-28 shrink-0"><span className={cn("mb-0.5 block text-[11px] font-medium", lbl)}>Expected closures</span>
          <input type="number" min={0} max={999} inputMode="numeric" value={expected} onChange={(e) => setExpected(e.target.value)} aria-label="Expected closures this month"
            title={`For ${new Date(`${p.date}T00:00:00`).toLocaleString("en-IN", { month: "long" })}: stays until you change it`} className={cn(ic, "min-h-10 py-2")} /></label>
        <div className="min-w-[180px] flex-1"><span className={cn("mb-0.5 block text-[11px] font-medium", lbl)}>Lead check</span>
          <div className="flex gap-1" role="radiogroup" aria-label="Lead quality">
            {LEADS.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={lead === l} onClick={() => setLead(lead === l ? "" : l)}
                className={cn("min-h-10 flex-1 rounded-xl border px-1 text-xs font-semibold transition-colors", lead === l
                  ? l === "Good" ? "border-status-success bg-status-success text-white" : l === "Poor" ? "border-status-danger bg-status-danger text-white" : "border-ink bg-ink text-white"
                  : "border-surface-border bg-white text-ink hover:bg-surface")}>{l}</button>
            ))}
          </div></div>
      </div>
      <p className={cn("-mt-1 text-[11px]", "text-ink-faint")}>{p.visitsDue} visit{p.visitsDue === 1 ? "" : "s"} due today in their reports. Expected closures are for {new Date(`${p.date}T00:00:00`).toLocaleString("en-IN", { month: "long" })} and stay until changed.</p>
      <input value={leadNote} onChange={(e) => setLeadNote(e.target.value)} aria-label="Lead check note" placeholder="Lead note (optional)" maxLength={2000} className={cn(ic, "min-h-10 py-2")} />
      {area(builder, setBuilder, "Builder / other meeting (not site visits)", "Meeting with a builder or anything except site visits")}
      {area(suggestion, setSuggestion, "Suggestion", "Suggestion to help us grow faster")}
      {area(requirements, setRequirements, "Requirements", "Requirements (to make work easier and more efficient)")}
      {area(remarks, setRemarks, "Remarks", "Remarks")}
      {saveBar}
    </DraftForm>
  );
}
