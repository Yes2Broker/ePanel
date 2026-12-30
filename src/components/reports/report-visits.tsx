"use client";
// draft-exempt: only filters here (dates, person, search); nothing is typed and saved.

import { useMemo, useState } from "react";
import { Download, Footprints, MapPin, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SecondaryButton } from "@/components/ui/button";
import { EmptyState, ErrorBanner, Skeleton } from "@/components/ui/page";
import { DatePicker, Select } from "@/components/ui/pickers";
import { Avatar as PersonAvatar } from "@/components/ui/avatar";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { time12 } from "@/lib/report-format";
import { cn, formatDate, todayISO } from "@/lib/utils";
import type { ReportVisit } from "@/types";

/**
 * Daily Reports -> Site visits: every "Site visit done" from the daily reports, plus Sole
 * Selling walk-ins (labelled). Employees: their own. HR / Admin: everyone (person filter).
 * Tap a row to open that day's report.
 */
export function ReportVisitsTab({ isManager, onOpenReport }: { isManager: boolean; onOpenReport: (reportId: string) => void }) {
  const today = todayISO();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [person, setPerson] = useState("");
  const [type, setType] = useState<"" | "Visit" | "Walk-in">("");
  const [search, setSearch] = useState("");
  const q = useApi(() => api.reportVisits(from, to, isManager && person ? person : null), [from, to, person, isManager]);
  const people = useApi(() => (isManager ? api.listEmployees() : Promise.resolve([])), [isManager]);
  const peopleList = (people.data ?? []).filter((p) => p.status === "Active").sort((a, b) => a.name.localeCompare(b.name));

  const all = q.data ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all.filter((v) => (!type || v.type === type) && (!s || v.client.toLowerCase().includes(s) || v.employee.toLowerCase().includes(s)));
  }, [all, type, search]);
  const visits = all.filter((v) => v.type === "Visit").length;
  const walkIns = all.length - visits;

  const exportXlsx = async () => {
    const XLSX = await import("xlsx");
    const sheet = rows.map((v) => ({
      Date: v.date, ...(isManager ? { Employee: v.employee } : {}), Report: v.report, Client: v.client, Time: v.time ? time12(v.time) : "", Type: v.type,
    }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet), "Site visits");
    XLSX.writeFile(wb, `Y2B_Site_Visits_${from}_to_${to}.xlsx`);
  };

  // Group by day for an easy read.
  const days = useMemo(() => {
    const m = new Map<string, ReportVisit[]>();
    rows.forEach((v) => { m.set(v.date, [...(m.get(v.date) ?? []), v]); });
    return Array.from(m.entries());
  }, [rows]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:max-w-md">
        <button type="button" onClick={() => setType(type === "Visit" ? "" : "Visit")} aria-pressed={type === "Visit"}
          className={cn("rounded-2xl bg-white p-3 text-left shadow-card hover:bg-surface", type === "Visit" && "ring-2 ring-brand")}>
          <p className="flex items-center gap-1.5 text-xs text-ink-muted"><MapPin className="h-3.5 w-3.5" />Site visits done</p>
          <p className="text-2xl font-semibold tabular-nums text-ink" data-count-visits>{visits}</p>
        </button>
        <button type="button" onClick={() => setType(type === "Walk-in" ? "" : "Walk-in")} aria-pressed={type === "Walk-in"}
          className={cn("rounded-2xl bg-white p-3 text-left shadow-card hover:bg-surface", type === "Walk-in" && "ring-2 ring-brand")}>
          <p className="flex items-center gap-1.5 text-xs text-ink-muted"><Footprints className="h-3.5 w-3.5" />Walk-ins</p>
          <p className="text-2xl font-semibold tabular-nums text-ink" data-count-walkins>{walkIns}</p>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <DatePicker ariaLabel="From" value={from} max={to} onChange={(v) => v && setFrom(v)} />
        <span className="text-sm text-ink-faint">to</span>
        <DatePicker ariaLabel="To" value={to} min={from} max={today} onChange={(v) => v && setTo(v)} />
        {isManager && <Select ariaLabel="Person" value={person} onChange={setPerson} placeholder="Everyone"
          options={[{ value: "", label: "Everyone" }, ...peopleList.map((p) => ({ value: p.id, label: p.name }))]} />}
        <Select ariaLabel="Type" value={type} onChange={(v) => setType(v as typeof type)}
          options={[{ value: "", label: "Visits and walk-ins" }, { value: "Visit", label: "Site visits only" }, { value: "Walk-in", label: "Walk-ins only" }]} />
        <label className="flex h-11 min-w-[180px] flex-1 items-center gap-2 rounded-full border border-surface-border bg-white px-3.5 text-sm text-ink-muted focus-within:border-brand sm:max-w-xs">
          <Search className="h-4 w-4 shrink-0" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={isManager ? "Search client or person" : "Search client"} aria-label="Search site visits" className="min-w-0 flex-1 bg-transparent text-ink outline-none" />
        </label>
        <SecondaryButton onClick={exportXlsx} disabled={!rows.length} className="ml-auto"><Download className="h-4 w-4" /> Excel</SecondaryButton>
      </div>

      <ErrorBanner message={q.error} onRetry={q.reload} />
      {q.loading && !q.data ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : !rows.length ? (
        <EmptyState icon={MapPin} title="No site visits here" text={all.length ? "Try other filters." : "Site visits marked done in the daily reports show here."} />
      ) : (
        <div className="space-y-3" data-report-visits>
          {days.map(([day, list]) => (
            <Card key={day} className="overflow-hidden">
              <p className="flex items-baseline justify-between border-b border-surface-border bg-surface/60 px-4 py-2 text-xs font-semibold text-ink-muted">
                <span>{formatDate(day, { weekday: true })}</span><span className="font-normal">{list.length}</span>
              </p>
              <ul className="divide-y divide-surface-border">
                {list.map((v) => (
                  <li key={`${v.type}:${v.id}`}>
                    <button type="button" disabled={!v.reportId} onClick={() => v.reportId && onOpenReport(v.reportId)} data-visit={v.client}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface disabled:hover:bg-transparent">
                      {isManager && <PersonAvatar name={v.employee} id={v.employeeId} className="h-7 w-7 shrink-0 text-[10px]" />}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-ink">
                          {v.client}
                          {v.type === "Walk-in" && <span className="rounded-full bg-status-warningBg px-2 py-0.5 text-[11px] font-semibold text-status-warning">Walk-in</span>}
                        </span>
                        <span className="block truncate text-xs text-ink-muted">{[isManager && v.employee, v.report].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className="shrink-0 text-sm tabular-nums text-ink-muted">{v.time ? time12(v.time) : ""}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
