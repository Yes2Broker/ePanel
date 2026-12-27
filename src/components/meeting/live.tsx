"use client";
// draft-exempt: the name search is a filter; answers keep drafts in RoomPersonDetails (AnswerForm).

import { useState } from "react";
import { Check, ChevronLeft, ChevronRight, List, Search } from "lucide-react";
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
  const s = q.data;
  if (!s) return <Skeleton className="h-72" />;
  const people = ordered(s.roster ?? []);
  const done = people.filter((p) => p.answered).length;
  const i = people.findIndex((p) => p.id === person);

  if (person && i >= 0) {
    const go = (k: number) => { const n = people[k]; if (n) { setPerson(n.id); window.scrollTo({ top: 0 }); } };
    const navBtn = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-30";
    return (
      <div className="-mx-1 rounded-2xl bg-[#17181c] p-2 [color-scheme:dark] sm:mx-0" data-live-person>
        <div className="mb-2 flex items-center gap-1 text-white">
          <button type="button" onClick={() => setPerson(null)} className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm text-white/80 hover:bg-white/10 hover:text-white">
            <List className="h-4 w-4" />All
          </button>
          <span className="flex-1 text-center text-xs tabular-nums text-white/50">{i + 1} of {people.length}</span>
          <button type="button" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous person" className={navBtn}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" onClick={() => go(i + 1)} disabled={i === people.length - 1} aria-label="Next person" className={navBtn}><ChevronRight className="h-5 w-5" /></button>
        </div>
        <RoomPersonDetails key={person} employeeId={person} date={s.today} onSaved={q.reload} />
      </div>
    );
  }

  const shown = people.filter((p) => !search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-3" data-live-list>
      <p className="text-sm text-ink-muted"><b className="text-ink">{done}</b> of {people.filter((p) => !p.off).length} done today. Tap a name to see their previous day and fill today&apos;s questions.</p>
      <label className="flex h-11 items-center gap-2 rounded-xl border border-surface-border bg-white px-3 text-sm text-ink-muted focus-within:border-brand">
        <Search className="h-4 w-4 shrink-0" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search people" className="min-w-0 flex-1 bg-transparent text-ink outline-none" />
      </label>
      <ul className="divide-y divide-surface-border overflow-hidden rounded-2xl bg-white shadow-card">
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setPerson(p.id)} data-person={p.name}
              className={cn("flex min-h-12 w-full items-center gap-2.5 px-3 text-left text-sm hover:bg-surface/60", p.off && "text-ink-faint")}>
              <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", p.answered ? "bg-status-success text-white" : "bg-surface text-ink-muted")}>
                {p.answered ? <Check className="h-4 w-4" aria-label="Done" /> : initials(p.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{p.name}</span>
                <span className="block truncate text-xs text-ink-faint">{p.off ?? p.groups.join(", ")}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" />
            </button>
          </li>
        ))}
        {!shown.length && <li className="px-3 py-6 text-center text-sm text-ink-faint">No one found.</li>}
      </ul>
    </div>
  );
}
