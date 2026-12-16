"use client";
// draft-exempt: month picker and an employee filter only; nothing is typed or saved here.

import { useState } from "react";
import { Car, Download } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SecondaryButton } from "@/components/ui/button";
import { MonthField, Select } from "@/components/ui/pickers";
import { EmptyState, ErrorBanner, Skeleton, tableHeadCls } from "@/components/ui/page";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { dayLabel } from "@/lib/site-visits";
import { rupees } from "@/components/site-visits/visits-list";
import { todayISO } from "@/lib/utils";

/**
 * Attendance > Travel allowance: one row per Site Visit with kilometres (km x the visit's saved rate).
 * Admin sees everyone (with an employee filter); everyone else, HR included, only their own (the
 * database decides: supabase/travel_allowance.sql).
 */
export function TravelAllowance() {
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [emp, setEmp] = useState("");
  const ta = useApi(() => api.travelAllowance(month, emp || null), [month, emp]);
  const d = ta.data;
  const totalKm = (d?.rows ?? []).reduce((s, r) => s + Number(r.km), 0);
  const exportXlsx = async () => {
    if (!d) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const rows = d.rows.map((r) => ({ Date: r.date, ...(d.admin ? { Employee: r.employee } : {}), Customer: r.customer, "Project(s)": r.projects.join(", "), Km: Number(r.km), "Rate (Rs/km)": Number(r.rate), "Amount (Rs)": Number(r.amount) }));
    rows.push({ Date: "Total", ...(d.admin ? { Employee: "" } : {}), Customer: "", "Project(s)": "", Km: Math.round(totalKm * 10) / 10, "Rate (Rs/km)": "" as unknown as number, "Amount (Rs)": Number(d.total) });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Travel allowance");
    XLSX.writeFile(wb, `Y2B_Travel_Allowance_${month}.xlsx`);
  };
  return (
    <section className="space-y-3" aria-label="Travel allowance">
      <div className="flex flex-wrap items-center gap-2">
        <MonthField ariaLabel="Month" value={month} max={todayISO().slice(0, 7)} onChange={setMonth} />
        {d?.admin && (
          <Select value={emp} onChange={setEmp} ariaLabel="Employee" placeholder="All employees" autoSingle={false}
            options={[{ value: "", label: "All employees" }, ...d.employees.map((e) => ({ value: e.id, label: e.name }))]} />
        )}
        <SecondaryButton onClick={exportXlsx} disabled={!d?.rows.length} className="ml-auto"><Download className="h-4 w-4" />Excel</SecondaryButton>
      </div>
      <Card className="flex flex-wrap items-baseline gap-x-6 gap-y-1 p-4">
        <p className="text-sm text-ink-muted">Month total</p>
        <p className="text-2xl font-semibold tabular-nums text-ink" aria-label="Month total" data-ta-total>{rupees(Number(d?.total ?? 0))}</p>
        <p className="text-sm tabular-nums text-ink-faint">{(d?.rows.length ?? 0)} visit{d?.rows.length === 1 ? "" : "s"} · {Math.round(totalKm * 10) / 10} km</p>
      </Card>
      {ta.error ? <ErrorBanner message={ta.error} onRetry={ta.reload} /> : !d ? <Skeleton className="h-40" /> : !d.rows.length ? (
        <EmptyState icon={Car} title="No travel allowance this month" text="Site visits with kilometres show here." />
      ) : (
        <>
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm" aria-label="Travel allowance rows">
              <thead className={tableHeadCls}><tr>{["Date", ...(d.admin ? ["Employee"] : []), "Customer", "Project", "Km", "Rate", "Amount"].map((h) => <th key={h} className={`px-3 py-2.5 ${["Km", "Rate", "Amount"].includes(h) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id} className="border-b border-surface-border last:border-0">
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted">{dayLabel(r.date)}</td>
                    {d.admin && <td className="px-3 py-2.5">{r.employee}</td>}
                    <td className="px-3 py-2.5 text-ink">{r.customer}{r.doneBy && r.doneBy !== r.employee && <span className="block text-xs text-ink-faint" data-visit-by>Visit by {r.doneBy}</span>}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{r.projects.join(", ")}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{Number(r.km)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">{rupees(Number(r.rate))}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">{rupees(Number(r.amount))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t border-surface-border font-semibold"><td className="px-3 py-2.5" colSpan={d.admin ? 4 : 3}>Total</td><td className="px-3 py-2.5 text-right tabular-nums">{Math.round(totalKm * 10) / 10}</td><td /><td className="px-3 py-2.5 text-right tabular-nums">{rupees(Number(d.total))}</td></tr></tfoot>
            </table>
          </Card>
          <ul className="space-y-2 md:hidden" aria-label="Travel allowance list">
            {d.rows.map((r) => (
              <li key={r.id}><Card className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-ink">{r.customer}</p>
                    {r.doneBy && r.doneBy !== r.employee && <p className="text-xs text-ink-faint">Visit by {r.doneBy}</p>}
                    <p className="text-xs text-ink-faint">{dayLabel(r.date)}{d.admin ? ` · ${r.employee}` : ""}</p>
                  </div>
                  <p className="shrink-0 font-semibold tabular-nums text-ink">{rupees(Number(r.amount))}</p>
                </div>
                <p className="mt-1 text-sm tabular-nums text-ink-muted">{Number(r.km)} km × {rupees(Number(r.rate))}{r.projects.length ? ` · ${r.projects.join(", ")}` : ""}</p>
              </Card></li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
