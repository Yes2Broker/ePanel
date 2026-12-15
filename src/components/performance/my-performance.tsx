"use client";

import { Award } from "lucide-react";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { RankMove } from "@/components/performance/rank-move";

/**
 * Dashboard: this employee's own fortnight row and rank (latest finished period). Only their own
 * numbers (performance_mine); the full table is Admin-only. Shows nothing for Admin.
 */
export function MyPerformance() {
  const { data } = useApi(() => api.performanceMine().catch(() => null));
  if (!data) return null;
  const r = data.row;
  const stats: [string, string | number][] = [
    ["New Leads", r.newLeads], ["Total Leads", r.totalLeads ?? "–"], ["Active Leads", r.activeLeads ?? "–"], ["Hot Clients", r.hotClients],
    ["Calls", r.calls], ["Site Visits", r.siteVisits], ["Walk In", r.walkIn], ["Total Visits", r.totalVisits],
    ["Revisits", r.revisits], ["Converted", r.converted], ["Visit %", r.visitRate], ["Revisit %", r.revisitRate], ["Closure %", r.closureRate],
  ];
  return (
    <Card className="p-4 sm:p-5">
      <section aria-label="My performance">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-ink"><Award className="h-4 w-4 text-brand" aria-hidden />My performance · {data.period.label}</p>
          <p className="text-sm text-ink-muted">Rank <b className="text-lg text-ink" data-my-rank>{r.rank}</b> of {data.of} <RankMove move={r.move} /></p>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-5 lg:grid-cols-7 xl:grid-cols-[repeat(13,minmax(0,1fr))]">
          {stats.map(([k, v]) => (
            <div key={k} className="min-w-0"><dt className="truncate text-[11px] text-ink-faint">{k}</dt><dd className={k === "Total Visits" ? "text-sm font-extrabold tabular-nums text-ink" : "text-sm font-semibold tabular-nums text-ink"} data-stat={k}>{v}</dd></div>
          ))}
        </dl>
      </section>
    </Card>
  );
}
