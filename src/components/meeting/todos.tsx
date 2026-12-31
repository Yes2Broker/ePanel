"use client";

import { useState } from "react";
import { Check, ListTodo, NotebookText, Plus, Trash2, UserX } from "lucide-react";
import { PrimaryButton } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/pickers";
import { inputCls } from "@/components/ui/modal";
import { EmptyState, ErrorBanner, Skeleton } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraftFields } from "@/lib/drafts";
import { cn, formatDate } from "@/lib/utils";
import type { MeetingAnswers, MeetingTodo } from "@/types";

const box = "rounded-2xl bg-white shadow-card";

/**
 * One person's To Do list from the morning meeting. Open tasks stay until ticked done.
 * manage (host / Admin): add and delete. Everyone can tick their own (the database decides).
 */
export function TodoList({ todos, employeeId, date, today, manage, onChange }: {
  todos: MeetingTodo[]; employeeId: string; date: string; today: string; manage: boolean; onChange: () => void;
}) {
  const toast = useToast();
  const [task, setTask] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const draft = useDraftFields(manage ? `meeting-todo:${employeeId}` : null, { task: [task, setTask], due: [due, setDue] });
  const run = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await f(); if (ok) toast(ok); onChange(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const add = () => run(async () => { await api.meetingTodoAdd(employeeId, task, due || null, date); draft.clear(); setTask(""); setDue(""); }, "Task added.");
  const open = todos.filter((t) => !t.doneAt).length;
  return (
    <section className={cn(box, "p-3")} data-section="todos" aria-label="To Do">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink"><ListTodo className="h-4 w-4 text-brand" />To Do{open ? <span className="font-normal text-ink-muted">· {open} open</span> : null}</p>
      {!todos.length ? <p className="py-1 text-[12.5px] text-ink-faint">Nothing open.</p> : (
        <ul className="space-y-1">
          {todos.map((t) => {
            const late = !t.doneAt && t.due && t.due < today;
            return (
              <li key={t.id} className="flex items-start gap-2 rounded-xl px-1 py-1" data-todo={t.task}>
                <button type="button" role="checkbox" aria-checked={!!t.doneAt} aria-label={`Done: ${t.task}`} disabled={busy}
                  onClick={() => run(() => api.meetingTodoDone(t.id, !t.doneAt))}
                  className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border", t.doneAt ? "border-status-success bg-status-success text-white" : "border-surface-border bg-white hover:border-ink")}>
                  {t.doneAt && <Check className="h-4 w-4" />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className={cn("break-words text-[13px]", t.doneAt ? "text-ink-faint line-through" : "text-ink")}>{t.task}</p>
                  <p className="text-[11px] text-ink-faint">
                    {t.due && <span className={cn(late && "font-semibold text-status-danger")}>Due {formatDate(t.due)}{late ? " (late)" : ""} · </span>}
                    Added {formatDate(t.addedOn)}{t.doneAt && t.doneBy ? ` · done by ${t.doneBy}` : ""}
                  </p>
                </div>
                {manage && (
                  <button type="button" aria-label={`Delete ${t.task}`} disabled={busy} onClick={() => run(() => api.meetingTodoDelete(t.id), "Task deleted.")}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-faint hover:bg-status-dangerBg hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {manage && (
        <DraftForm draft={draft} className="mt-2 space-y-2 border-t border-surface-border pt-2">
          <input value={task} onChange={(e) => setTask(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && task.trim()) { e.preventDefault(); void add(); } }}
            aria-label="New task" placeholder="Add a task…" maxLength={500} className={cn(inputCls, "min-h-10 py-2")} />
          <div className="flex flex-wrap items-center gap-2">
            <DatePicker ariaLabel="Due date" value={due} min={today} onChange={setDue} placeholder="Due date (optional)" />
            <PrimaryButton onClick={add} disabled={busy || !task.trim()} className="ml-auto"><Plus className="h-4 w-4" />Add</PrimaryButton>
          </div>
        </DraftForm>
      )}
    </section>
  );
}

const LINES: [keyof MeetingAnswers, string][] = [["builder_meeting", "Builder / other meeting"], ["suggestion", "Suggestion"], ["requirements", "Requirements"], ["remarks", "Remarks"]];

/** Everyone's own Meeting MoM page: their To Do list and their meetings, newest first. */
export function MyMeetings() {
  const q = useApi(() => api.meetingMine(), []);
  const d = q.data;
  if (q.error) return <ErrorBanner message={q.error} onRetry={q.reload} />;
  if (!d) return <Skeleton className="h-72" />;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:items-start">
      <TodoList todos={d.todos} employeeId={d.id} date={d.today} today={d.today} manage={false} onChange={q.reload} />
      <section className="space-y-2" aria-label="My meetings">
        <p className="flex items-center gap-1.5 px-1 text-sm font-semibold text-ink"><NotebookText className="h-4 w-4 text-brand" />My meetings</p>
        {!d.meetings.length ? <EmptyState icon={NotebookText} title="No meetings yet" text="What the host notes for you in the morning meeting shows here." /> : d.meetings.map((m) => {
          const a = m.answers;
          const lines = (d.short ? LINES.filter(([k]) => k === "remarks") : LINES).filter(([k]) => a[k]);
          return (
            <div key={m.date} className={cn(box, "p-4")} data-my-meeting={m.date}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-ink">{formatDate(m.date, { weekday: true })}</p>
                {a.absent && <span className="inline-flex items-center gap-1 rounded-full bg-status-dangerBg px-2 py-0.5 text-[11px] font-semibold text-status-danger"><UserX className="h-3 w-3" />Not attended</span>}
                {!d.short && a.visits_today != null && <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink">Visits {a.visits_today}</span>}
                {!d.short && a.lead_quality && <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink">Leads {a.lead_quality}</span>}
              </div>
              {a.lead_note && !d.short && <p className="mt-1 text-[13px] text-ink-muted">Lead note: <span className="text-ink">{a.lead_note}</span></p>}
              {lines.map(([k, label]) => <p key={k} className="mt-1 whitespace-pre-wrap break-words text-[13px] text-ink-muted">{label}: <span className="text-ink">{String(a[k])}</span></p>)}
              {!lines.length && !a.lead_note && !a.absent && <p className="mt-1 text-[13px] text-ink-faint">Nothing noted.</p>}
            </div>
          );
        })}
      </section>
    </div>
  );
}

/** Host: mark a person as not attended today (or undo). */
export function AbsentButton({ absent, employeeId, date, onChange }: { absent: boolean; employeeId: string; date: string; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const flip = async () => {
    setBusy(true);
    try { await api.meetingAbsentSet(date, employeeId, !absent); onChange(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={flip} disabled={busy} aria-pressed={absent} title={absent ? "Marked as not attended. Tap to undo." : "Mark as not attended"}
      className={cn("flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold", absent ? "bg-status-danger text-white" : "bg-surface text-ink-muted hover:text-ink")}>
      <UserX className="h-3.5 w-3.5" />Not attended
    </button>
  );
}

