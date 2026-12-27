"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Circle } from "lucide-react";
import { Modal, inputCls } from "@/components/ui/modal";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { Skeleton } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraftFields } from "@/lib/drafts";
import { cn, formatDate } from "@/lib/utils";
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
                        className={cn("flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-surface", selected === r.id && "bg-surface")}>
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

const LEADS = [{ value: "Good", label: "Good" }, { value: "Average", label: "Average" }, { value: "Poor", label: "Poor" }];
const Q: [keyof MeetingAnswers, string][] = [
  ["visits_today", "Visits scheduled today"], ["builder_meeting", "Meeting with a builder or anything except site visits"],
  ["lead_quality", "Good leads? (lead check)"], ["suggestion", "Suggestion to help us grow faster"],
  ["requirements", "Requirements (to make work easier and more efficient)"], ["remarks", "Remarks"],
];

/** One saved set of answers, read-only. */
export function AnswersView({ a }: { a: MeetingAnswers | null }) {
  if (!a) return <p className="text-sm text-ink-faint">Nothing saved.</p>;
  return (
    <dl className="space-y-1.5 text-sm">
      {Q.map(([k, label]) => {
        const v = k === "lead_quality" ? [a.lead_quality, a.lead_note].filter(Boolean).join(" · ") : a[k];
        return <div key={k}><dt className="text-xs text-ink-faint">{label}</dt><dd className="whitespace-pre-wrap break-words text-ink">{v === null || v === "" || v === undefined ? "-" : String(v)}</dd></div>;
      })}
    </dl>
  );
}

/** The host's form for one person, beside their previous day's report and previous meeting. */
export function PersonPanel({ employeeId, date, onClose, onSaved }: { employeeId: string; date: string; onClose: () => void; onSaved?: () => void }) {
  const q = useApi(() => api.meetingPerson(employeeId, date), [employeeId, date]);
  const p = q.data;
  return (
    <Modal open onClose={onClose} size="lg" title={p ? p.name : "Loading…"} subtitle={p ? `${p.groups.join(", ")} · ${formatDate(date, { weekday: true })}` : undefined}>
      {!p ? <Skeleton className="h-64" /> : (
        <div className="grid gap-5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <AnswerForm key={`${p.id}:${p.date}`} p={p} onSaved={() => { q.reload(); onSaved?.(); }} />
          <div className="space-y-4">
            <section data-prev-report>
              <p className="text-sm font-semibold text-ink">Previous day report{p.prevReportDate ? ` · ${formatDate(p.prevReportDate, { weekday: true })}` : ""}</p>
              {!p.prevReports.length ? <p className="mt-1 text-sm text-ink-faint">No report before this day.</p> : p.prevReports.map((r) => (
                <div key={r.id} className="mt-2 rounded-xl border border-surface-border p-2.5 text-sm">
                  <p className="font-medium text-ink">{r.title}</p>
                  <p className="mt-0.5 text-ink-muted">Leads {r.leads} · Calls {r.calls} · Positive {r.positive} · Scheduled {r.scheduled} · Visits done {r.done}{r.walkIn ? ` · Walk-ins ${r.walkIn}` : ""} · <span className={cn(r.tokens > 0 && "font-semibold text-[#8a5a12]")}>Tokens {r.tokens}</span></p>
                </div>
              ))}
            </section>
            <section className="rounded-xl bg-surface p-3" data-prev-meeting>
              <p className="mb-1.5 text-sm font-semibold text-ink">Previous meeting{p.prevMeetingDate ? ` · ${formatDate(p.prevMeetingDate, { weekday: true })}` : ""}</p>
              <AnswersView a={p.prevAnswers} />
            </section>
          </div>
        </div>
      )}
    </Modal>
  );
}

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
  const draft = useDraftFields(`meeting:${p.date}:${p.id}`, {
    visits: [visits, setVisits], builder: [builder, setBuilder], lead: [lead, setLead], leadNote: [leadNote, setLeadNote],
    suggestion: [suggestion, setSuggestion], requirements: [requirements, setRequirements], remarks: [remarks, setRemarks],
  }, { fresh });
  const save = async () => {
    setSaving(true);
    try {
      await api.meetingAnswerSave(p.date, p.id, { visitsToday: visits, builderMeeting: builder, leadQuality: lead, leadNote, suggestion, requirements, remarks });
      draft.clear(); toast(`Saved for ${p.name}.`); onSaved();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  const area = (value: string, set: (v: string) => void, label: string) => (
    <label className="block"><span className="mb-1 block text-xs font-medium text-ink-muted">{label}</span>
      <textarea rows={2} value={value} onChange={(e) => set(e.target.value)} aria-label={label} maxLength={2000} className={cn(inputCls, "min-h-16")} /></label>
  );
  return (
    <DraftForm draft={draft} className="space-y-3" >
      <label className="block"><span className="mb-1 block text-xs font-medium text-ink-muted">Visits scheduled today</span>
        <input type="number" min={0} inputMode="numeric" value={visits} onChange={(e) => setVisits(e.target.value)} aria-label="Visits scheduled today" className={inputCls} />
        <span className="mt-0.5 block text-xs text-ink-faint">{p.visitsDue} due today in their reports.</span></label>
      {area(builder, setBuilder, "Meeting with a builder or anything except site visits")}
      <div><span className="mb-1 block text-xs font-medium text-ink-muted">Good leads? (lead check)</span>
        <div className="flex flex-wrap gap-2">
          <Select variant="field" value={lead} onChange={(v) => setLead(v as typeof lead)} ariaLabel="Lead quality" placeholder="Choose" autoSingle={false}
            options={[{ value: "", label: "Not asked" }, ...LEADS]} />
          <input value={leadNote} onChange={(e) => setLeadNote(e.target.value)} aria-label="Lead check note" placeholder="Note (optional)" maxLength={2000} className={cn(inputCls, "min-w-0 flex-1")} />
        </div></div>
      {area(suggestion, setSuggestion, "Suggestion to help us grow faster")}
      {area(requirements, setRequirements, "Requirements (to make work easier and more efficient)")}
      {area(remarks, setRemarks, "Remarks")}
      <div className="flex gap-2 pt-1">
        <PrimaryButton onClick={save} disabled={saving} className="flex-1 justify-center">{saving ? "Saving…" : "Save answers"}</PrimaryButton>
        {a?.updated_at && <SecondaryButton disabled className="pointer-events-none text-xs">Saved {new Date(a.updated_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</SecondaryButton>}
      </div>
    </DraftForm>
  );
}
