/**
 * The Performance table's columns, used everywhere it appears (page, share image, WhatsApp image).
 * Total Leads / Active Leads show "–" until a CRM upload.
 */
export interface PerfCellsRow {
  newLeads: number; totalLeads: number | null; activeLeads: number | null; hotClients: number; calls: number;
  siteVisits: number; walkIn: number; totalVisits: number; revisits: number; converted: number;
  visitRate: string; revisitRate: string; closureRate: string;
}
export const PERF_COLS = [["New", "Leads"], ["Total", "Leads"], ["Active", "Leads"], ["Calls", ""], ["Site", "Visits"], ["Walk", "In"],
  ["Total", "Visits"], ["Revisits", ""], ["Hot", "Clients"], ["Converted", ""], ["Visit", "%"], ["Revisit", "%"], ["Closure", "%"]] as const;
export const PERF_COL_NAMES = PERF_COLS.map(([a, b]) => (b ? `${a} ${b}` : a));
export const PERF_BOLD = 6;   // Total Visits
const dash = (n: number | null) => (n == null ? "–" : n);

export const perfCells = (r: PerfCellsRow): (string | number)[] => [r.newLeads, dash(r.totalLeads), dash(r.activeLeads), r.calls, r.siteVisits, r.walkIn,
  r.totalVisits, r.revisits, r.hotClients, r.converted, r.visitRate, r.revisitRate, r.closureRate];

/** One decimal, 0.0% when the divisor is 0 (same as private.pct in SQL). */
const pct = (a: number, b: number) => `${b ? (Math.round((a / b) * 1000) / 10).toFixed(1) : "0.0"}%`;

/** The team total: counts summed, % worked out from the totals (never added or averaged). Not a person: no rank. */
export function perfTotal(rows: PerfCellsRow[]): PerfCellsRow {
  const sum = (k: keyof PerfCellsRow) => rows.reduce((t, r) => t + ((r[k] as number | null) ?? 0), 0);
  const crm = rows.some((r) => r.totalLeads != null);
  const t = {
    newLeads: sum("newLeads"), totalLeads: crm ? sum("totalLeads") : null, activeLeads: crm ? sum("activeLeads") : null, hotClients: sum("hotClients"),
    calls: sum("calls"), siteVisits: sum("siteVisits"), walkIn: sum("walkIn"), totalVisits: sum("totalVisits"), revisits: sum("revisits"), converted: sum("converted"),
  };
  return { ...t, visitRate: pct(t.siteVisits, t.newLeads), revisitRate: pct(t.revisits, t.siteVisits + t.revisits), closureRate: pct(t.converted, t.totalVisits) };
}
