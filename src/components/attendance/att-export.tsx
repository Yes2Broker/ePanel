"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { MonthField } from "@/components/ui/pickers";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import type { TemplateFill } from "@/lib/attendance-template";

/**
 * Attendance → Export (HR / Admin): a month's saved attendance as the monthly template
 * (the same file "Fill from eTimeOffice" makes: Date, Day, Employee Code, Name, In Time,
 * Out Time, Paid Leave, Remark), filled from the panel, so it can be edited and uploaded back.
 */
export function AttendanceExportButton() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const [{ buildAttendanceTemplate }, employees, days, paidDays] = await Promise.all([
        import("@/lib/attendance-template"), api.listEmployees(), api.attTeamDays(`${month}-01`, null), api.paidLeaveDays(month)]);
      const fill: TemplateFill = { times: {}, check: [], noCheck: true };
      for (const { employee, day } of days) if (day.in || day.out) (fill.times[employee.id] ??= {})[day.date] = { in: day.in ?? "", out: day.out ?? "" };
      const paid: Record<string, Record<string, { reason: string; halfDay: boolean }>> = {};
      for (const d of paidDays) (paid[d.employeeId] ??= {})[d.date] = { reason: d.reason, halfDay: d.halfDay };
      const t = await buildAttendanceTemplate(employees, month, fill, paid);
      const url = URL.createObjectURL(new Blob([t.data as Uint8Array<ArrayBuffer>], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a");
      a.href = url; a.download = t.name; a.click();
      URL.revokeObjectURL(url);
      toast(`Exported ${t.people} people.`);
      setOpen(false);
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };

  return (
    <>
      <SecondaryButton onClick={() => setOpen(true)}><Download className="h-4 w-4" />Export</SecondaryButton>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="Export attendance" size="sm"
          footer={<div className="flex justify-end gap-2">
            <SecondaryButton onClick={() => setOpen(false)}>Cancel</SecondaryButton>
            <PrimaryButton onClick={download} disabled={busy}><Download className="h-4 w-4" />{busy ? "Preparing…" : "Download"}</PrimaryButton>
          </div>}>
          <div className="space-y-3">
            {/* draft-exempt: picks the month to export, not data entry */}
            <MonthField ariaLabel="Export month" value={month} onChange={setMonth} />
            <p className="text-sm text-ink-muted">The saved In / Out times and paid leaves of every active employee, in the same format as Fill from eTimeOffice. Edit it and upload it back if needed.</p>
          </div>
        </Modal>
      )}
    </>
  );
}
