"use client";
// draft-exempt: the employee search box is a filter.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, FileText, Maximize2, Minimize2, Search } from "lucide-react";
import { time12 } from "@/lib/report-format";
import { cn, formatDate, initials } from "@/lib/utils";
import type { MeetingRosterRow, MeetingState } from "@/types";
import { groupOrder } from "@/components/meeting/meeting-parts";

/** Meeting room colours: a dark call screen, separate from the panel's look. */
export const room = {
  bg: "bg-[#17181c]",
  panel: "bg-[#222328]",
  line: "border-white/10",
};

export const ctrlBtn = "flex h-12 w-12 items-center justify-center rounded-full transition-colors disabled:opacity-40";
export const ctrlOn = "bg-[#3a3b42] text-white hover:bg-[#4a4b53]";
export const ctrlOff = "bg-[#ea4335] text-white hover:bg-[#d93025]";

/** The browser's real full screen for the whole room (the room already fills the window). */
export function useRoomFullscreen() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggle = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);
  return { full, toggle };
}

export function FullscreenCtrl({ full, onClick }: { full: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={full ? "Exit full screen" : "Full screen"} title={full ? "Exit full screen" : "Full screen"} className={cn(ctrlBtn, ctrlOn)}>
      {full ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
    </button>
  );
}

/** Top bar: back to the panel, the meeting, live dot, MoM for host / Admin. */
export function RoomTopBar({ state, live, children }: { state: MeetingState; live: boolean; children?: React.ReactNode }) {
  return (
    <header className={cn("flex h-14 shrink-0 items-center gap-3 border-b px-3 text-white sm:px-4", room.line)}>
      <Link href="/dashboard" className="flex h-10 w-10 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white" aria-label="Back to the panel" title="Back to the panel">
        <ArrowLeft className="h-5 w-5" />
      </Link>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 truncate text-sm font-semibold sm:text-base">
          Morning Meeting
          {live && <span className="inline-flex items-center gap-1 rounded-full bg-[#ea4335] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide" data-live>Live</span>}
        </p>
        <p className="truncate text-xs text-white/55">{formatDate(state.today, { weekday: true })} · {time12(state.time)}{live ? ` · ${state.joinedCount} in the meeting` : ""}</p>
      </div>
      {children}
      {state.me.canSee && (
        <Link href="/meeting?tab=mom" target="_blank" rel="noopener" title="Opens in a new tab; the meeting keeps running" className="hidden items-center gap-1.5 rounded-full px-3 py-2 text-sm text-white/75 hover:bg-white/10 hover:text-white sm:flex">
          <FileText className="h-4 w-4" />MoM
        </Link>
      )}
    </header>
  );
}

/** Left column: every employee, by group (Yes2Broker, then each project), joined first. */
export function EmployeeList({ roster, selected, onPick }: { roster: MeetingRosterRow[]; selected: string | null; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const shown = roster.filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const expected = (r: MeetingRosterRow) => !r.off || r.joined;
  const working = roster.filter(expected);
  const groups = Array.from(new Set(roster.flatMap((r) => r.groups))).sort(groupOrder);
  return (
    <div className="flex h-full flex-col text-white" data-roster>
      <div className={cn("shrink-0 border-b p-3", room.line)}>
        <p className="text-sm font-semibold">Employees</p>
        <p className="text-xs text-white/55"><b className="text-white">{working.filter((r) => r.joined).length}</b> of {working.length} joined</p>
        <label className="mt-2 flex h-9 items-center gap-2 rounded-lg bg-white/5 px-2.5 text-sm text-white/60 focus-within:bg-white/10">
          <Search className="h-4 w-4 shrink-0" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search employees" className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-white/40" />
        </label>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2">
        {groups.map((g) => {
          const people = shown.filter((r) => r.groups.includes(g)).sort((a, b) => Number(b.joined) - Number(a.joined) || a.name.localeCompare(b.name));
          if (!people.length) return null;
          const all = roster.filter((r) => r.groups.includes(g));
          return (
            <div key={g} data-group={g}>
              <p className="flex items-center justify-between px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-white/45">
                <span className="truncate">{g}</span><span>{all.filter((r) => r.joined).length}/{all.filter(expected).length}</span>
              </p>
              <ul>
                {people.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => onPick(r.id)} data-person={r.name} data-joined={r.joined ? "" : undefined}
                      className={cn("flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm transition-colors",
                        selected === r.id ? "bg-[#8ab4f8]/20 text-white" : "hover:bg-white/5", !r.joined && selected !== r.id && "text-white/50")}>
                      <span className="relative shrink-0">
                        <span className={cn("flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-semibold", r.joined ? "bg-[#5f6368] text-white" : "bg-white/10 text-white/60")}>{initials(r.name)}</span>
                        <span className={cn("absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#222328]", r.joined ? "bg-[#34a853]" : "bg-[#5f6368]")} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">{r.name}</span>
                      {r.off && !r.joined && <span className="shrink-0 text-[11px] text-white/40">{r.off}</span>}
                      {r.answered && <Check className="h-4 w-4 shrink-0 text-[#34a853]" aria-label="Answers saved" />}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Columns for n video tiles so they fill the stage. */
export function gridCols(n: number) {
  return n <= 1 ? "grid-cols-1" : n <= 4 ? "grid-cols-2" : n <= 9 ? "grid-cols-3" : n <= 16 ? "grid-cols-4" : "grid-cols-5";
}
