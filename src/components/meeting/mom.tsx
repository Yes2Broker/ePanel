"use client";

import { useState } from "react";
import { Download, FileText, Share2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/pickers";
import { inputCls } from "@/components/ui/modal";
import { EmptyState, Skeleton, tableHeadCls } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraftFields } from "@/lib/drafts";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import type { MeetingMom } from "@/types";
import { PersonSidebar, groupOrder } from "@/components/meeting/meeting-parts";
import { MomShare } from "@/components/meeting/mom-share";

const csvCell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** Minutes of the meeting, day by day (host + Admin). */
export function MomTab({ today }: { today: string }) {
  const [date, setDate] = useState(today);
  const [person, setPerson] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const q = useApi(() => api.meetingMom(date), [date]);
  const d = q.data;

  const exportCsv = (m: MeetingMom) => {
    const rows = [["Name", "Group", "Off", "Not attended", "To Do", "Visits scheduled today", "Expected closures (month)", "Builder / other meeting", "Leads", "Lead note", "Suggestion", "Requirements", "Remarks"],
      ...m.people.map((p) => [p.name, p.groups.join(" / "), p.off ?? "", p.absent ? "Yes" : "", (p.todos ?? []).map((t) => t.task).join("; "), p.answers?.visits_today ?? "", p.expected ?? "",
        p.answers?.builder_meeting ?? "", p.answers?.lead_quality ?? "", p.answers?.lead_note ?? "", p.answers?.suggestion ?? "", p.answers?.requirements ?? "", p.answers?.remarks ?? ""])];
    const text = `MoM ${m.date}\n${m.notes ? `Notes: ${m.notes.replace(/\n/g, " ")}\n` : ""}\n` + rows.map((r) => r.map(csvCell).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }));
    a.download = `Y2B_Meeting_MoM_${m.date}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      {person && <PersonSidebar employeeId={person} date={date} collapsed={collapsed} onCollapse={setCollapsed} onClose={() => setPerson(null)} onSaved={q.reload} />}
    <div className="min-w-0 flex-1 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {/* draft-exempt: the day picker is a filter */}
        <DatePicker ariaLabel="Meeting date" value={date} max={today} onChange={(v) => v && setDate(v)} />
        {d && d.days.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {d.days.slice(0, 7).map((x) => (
              <button key={x} type="button" onClick={() => setDate(x)} className={cn("min-h-9 rounded-full px-3 text-xs font-medium", x === date ? "bg-ink text-white" : "bg-white text-ink-muted shadow-card")}>{formatDate(x)}</button>
            ))}
          </div>
        )}
        {d && <div className="flex gap-2 sm:ml-auto">
          <SecondaryButton onClick={() => exportCsv(d)}><Download className="h-4 w-4" />CSV</SecondaryButton>
          <SecondaryButton onClick={() => setSharing(true)}><Share2 className="h-4 w-4" />Share</SecondaryButton>
        </div>}
        {sharing && d && <MomShare m={d} onClose={() => setSharing(false)} />}
      </div>
      {!d ? <Skeleton className="h-64" /> : (
        <>
          <Card className="p-4">
            <NotesForm key={d.date} m={d} onSaved={q.reload} />
          </Card>
          {!d.people.length ? <EmptyState icon={FileText} title="No one for this day" text="Pick another day." /> : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm" data-mom>
                <thead><tr className={tableHeadCls}>
                  {["Name", "Visits", "Expected", "Builder / other meeting", "Leads", "Suggestion", "Requirements", "Remarks", "To Do"].map((h) => <th key={h} className="whitespace-nowrap px-3 py-2.5 text-left font-medium">{h}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-surface-border">
                  {[...d.people].sort((a, b) => groupOrder(a.groups[0] ?? "Other", b.groups[0] ?? "Other") || a.name.localeCompare(b.name)).map((p) => (
                    <tr key={p.id} className="cursor-pointer align-top hover:bg-surface/60" onClick={() => { setPerson(p.id); setCollapsed(false); }} data-mom-row={p.name}>
                      <td className="px-3 py-2"><span className="font-medium text-ink">{p.name}</span><span className="block text-xs text-ink-faint">{p.groups.join(", ")}{p.off ? ` · ${p.off}` : ""}</span>{p.absent && <span className="mt-0.5 inline-block rounded-full bg-status-dangerBg px-2 py-0.5 text-[11px] font-semibold text-status-danger">Not attended</span>}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{p.answers?.visits_today ?? "-"}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums" data-col="expected">{p.expected ?? "-"}</td>
                      {[p.answers?.builder_meeting, [p.answers?.lead_quality, p.answers?.lead_note].filter(Boolean).join(" · "), p.answers?.suggestion, p.answers?.requirements, p.answers?.remarks].map((v, i) => (
                        <td key={i} className="max-w-[16rem] whitespace-pre-wrap break-words px-3 py-2 text-ink-muted">{v || "-"}</td>
                      ))}
                      <td className="max-w-[16rem] px-3 py-2 text-ink-muted">{p.todos?.length ? p.todos.map((t, k) => <span key={k} className={cn("block", t.done && "line-through")}>{t.task}</span>) : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </div>
    </div>
  );
}

function NotesForm({ m, onSaved }: { m: MeetingMom; onSaved: () => void }) {
  const toast = useToast();
  const [notes, setNotes] = useState(m.notes);
  const [saving, setSaving] = useState(false);
  const draft = useDraftFields(`meeting-notes:${m.date}`, { notes: [notes, setNotes] }, { fresh: () => ({ notes: m.notes }) });
  const save = async () => {
    setSaving(true);
    try { await api.meetingNotesSave(m.date, notes); draft.clear(); toast("MoM notes saved."); onSaved(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  return (
    <DraftForm draft={draft} className="mt-3 space-y-2">
      <label className="block"><span className="mb-1 block text-xs font-medium text-ink-muted">MoM notes for {formatDate(m.date, { weekday: true })}</span>
        <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="MoM notes" maxLength={20000} className={cn(inputCls, "min-h-24")}
          placeholder="Decisions, targets, follow-ups for the team…" /></label>
      <div className="flex items-center gap-3">
        <PrimaryButton onClick={save} disabled={saving}>{saving ? "Saving…" : "Save notes"}</PrimaryButton>
        {m.notesAt && <span className="text-xs text-ink-faint">Last saved {formatDateTime(m.notesAt)}{m.notesBy ? ` by ${m.notesBy}` : ""}</span>}
      </div>
    </DraftForm>
  );
}
