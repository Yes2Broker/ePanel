"use client";
// draft-exempt: the name search is a filter; answers keep drafts in RoomPersonDetails (AnswerForm).

import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, List, Search, UserX } from "lucide-react";
import { Skeleton } from "@/components/ui/page";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { cn, initials } from "@/lib/utils";
import type { MeetingRosterRow } from "@/types";
import { groupOrder } from "@/components/meeting/meeting-parts";
import { RoomPersonDetails } from "@/components/meeting/room-details";

/** Everyone once, in group order (Yes2Broker, each project, Other), people on leave / off last. */
function ordered(roster: MeetingRosterRow[]) {
  const first = (r: MeetingRosterRow) => [...r.groups].sort(groupOrder)[0] ?? "Other";
  return [...roster].sort((a, b) => Number(!!a.off) - Number(!!b.off) || groupOrder(first(a), first(b)) || a.name.localeCompare(b.name));
}

/**
 * The host's side panel for the morning meeting, made for a narrow window (about 20% of the
 * screen, Google Meet in the rest): a list of people, then one person at a time with their
 * previous day report / meeting and today's questions, Previous / Next to move on.
 */
export function LiveTab() {
  const q = useApi(() => api.meetingState(), []);
  const [person, setPerson] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const goRef = useRef<((k: number) => void) | null>(null);
  const idxRef = useRef(-1);
  // Left / right arrow: previous / next person (not while typing in a box).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !goRef.current) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); goRef.current(idxRef.current - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); goRef.current(idxRef.current + 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const s = q.data;
  if (!s) return <Skeleton className="h-72" />;
  const people = ordered(s.roster ?? []);
  const done = people.filter((p) => p.answered || p.absent).length;
  const absent = people.filter((p) => p.absent).length;
  const i = people.findIndex((p) => p.id === person);
  const go = (k: number) => { const n = people[k]; if (n) { setPerson(n.id); window.scrollTo({ top: 0 }); } };
  goRef.current = person && i >= 0 ? go : null;
  idxRef.current = i;

  if (person && i >= 0) {
    const navBtn = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-ink shadow-card hover:bg-surface disabled:opacity-40";
    return (
      <div className="space-y-3" data-live-person>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPerson(null)} className="flex h-10 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-medium text-ink shadow-card hover:bg-surface">
            <List className="h-4 w-4" />All
          </button>
          <span className="flex-1 text-center text-xs tabular-nums text-ink-muted">{i + 1} of {people.length}</span>
          <button type="button" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous person" title="Previous (left arrow)" className={navBtn}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" onClick={() => go(i + 1)} disabled={i === people.length - 1} aria-label="Next person" title="Next (right arrow)" className={navBtn}><ChevronRight className="h-5 w-5" /></button>
        </div>
        <p className="hidden text-center text-[11px] text-ink-faint [@media(hover:hover)]:block">Keys: left / right arrow = previous / next person · Ctrl+Enter = save answers</p>
        <RoomPersonDetails key={person} employeeId={person} date={s.today} onSaved={q.reload} onAnswered={() => { setPerson(null); window.scrollTo({ top: 0 }); }} />
      </div>
    );
  }

  const shown = people.filter((p) => !search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-3" data-live-list>
      <p className="text-sm text-ink-muted"><b className="text-ink">{done}</b> of {people.filter((p) => !p.off).length} done today{absent ? <>, <b className="text-status-danger">{absent}</b> not attended</> : null}. Tap a name to see their previous day and fill today&apos;s questions.</p>
      <label className="flex h-11 items-center gap-2 rounded-xl border border-surface-border bg-white px-3 text-sm text-ink-muted focus-within:border-brand">
        <Search className="h-4 w-4 shrink-0" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search people" className="min-w-0 flex-1 bg-transparent text-ink outline-none" />
      </label>
      <ul className="divide-y divide-surface-border overflow-hidden rounded-2xl bg-white shadow-card">
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setPerson(p.id)} data-person={p.name}
              className={cn("flex min-h-12 w-full items-center gap-2.5 px-3 text-left text-sm hover:bg-surface/60", p.off && "text-ink-faint")}>
              <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", p.absent ? "bg-status-danger text-white" : p.answered ? "bg-status-success text-white" : "bg-surface text-ink-muted")}>
                {p.absent ? <UserX className="h-4 w-4" aria-label="Not attended" /> : p.answered ? <Check className="h-4 w-4" aria-label="Done" /> : initials(p.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{p.name}{p.me && <span className="ml-1.5 text-xs font-normal text-ink-faint">(you)</span>}</span>
                <span className={cn("block truncate text-xs", p.absent ? "text-status-danger" : "text-ink-faint")}>{p.absent ? "Not attended" : p.off ?? (p.short ? "Remarks only" : p.groups.join(", "))}</span>
              </span>
              {!!p.todos && <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand" title={`${p.todos} open task${p.todos === 1 ? "" : "s"}`}>{p.todos} to do</span>}
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" />
            </button>
          </li>
        ))}
        {!shown.length && <li className="px-3 py-6 text-center text-sm text-ink-faint">No one found.</li>}
      </ul>
    </div>
  );
}
