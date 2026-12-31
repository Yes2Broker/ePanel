"use client";

import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Upload } from "lucide-react";
import { SecondaryButton } from "@/components/ui/button";
import { Loading, PageHeader, Tabs } from "@/components/ui/page";
import { AttUpdateBanner } from "@/components/attendance/att-update-banner";
import { useSession } from "@/context/session-context";
import { AttendanceList, SalarySheet } from "@/components/attendance/att-manage";
import { AttendanceUpload } from "@/components/attendance/att-upload";
import { AttendanceExportButton } from "@/components/attendance/att-export";
import { MyPaidLeaves, PaidLeaves } from "@/components/attendance/paid-leaves";
import { TravelAllowance } from "@/components/attendance/travel-allowance";

type Tab = "list" | "upload" | "paid" | "salary" | "mine" | "travel";

function AttendanceInner() {
  const { isManager, user } = useSession();
  const isAdmin = user?.role === "Admin";
  const router = useRouter();
  const pathname = usePathname();
  const q = useSearchParams();

  // Admin has no attendance of their own; HR also sees their own days.
  const tabs: { value: Tab; label: string; short?: string }[] = isManager ? [
    { value: "list", label: "Attendance" },
    { value: "paid", label: "Paid Leaves", short: "Paid" },
    ...(isAdmin ? [{ value: "salary" as Tab, label: "Salary sheet", short: "Salary" }] : [{ value: "mine" as Tab, label: "My attendance", short: "Mine" }]),
    { value: "travel", label: "Travel allowance", short: "Travel" },
  ] : [{ value: "mine", label: "My attendance", short: "Mine" }, { value: "travel", label: "Travel allowance", short: "Travel" }];
  const requested = q.get("tab") as Tab | null;
  // Upload is a button (HR / Admin), not a tab; ?tab=upload still opens it.
  const tab: Tab = requested === "upload" && isManager ? "upload" : requested && tabs.some((t) => t.value === requested) ? requested : isManager ? "list" : "mine";
  const go = (t: Tab) => router.replace(`${pathname}?tab=${t}`);

  const subtitle = {
    list: "One row per person per day. Tap a row to change it.",
    upload: "eTimeOffice report or the upload template. Preview first, then import.",
    paid: "Days off that count as paid leave: festivals, birthdays and so on.",
    salary: "Salary sheet",
    mine: "Late after 10:30 (first 2 a month free, then ½ day each). Under 8 hours = ½ day.",
    travel: isManager ? "Site visit kilometres and extra kilometres × each rate. Everyone, or one person." : "Your site visit kilometres and extra kilometres × your rate.",
  }[tab];

  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4">
      <PageHeader title={tab === "upload" ? "Upload attendance" : "Attendance"} subtitle={subtitle}
        actions={isManager && (tab === "upload"
          ? <SecondaryButton onClick={() => go("list")}><ArrowLeft className="h-4 w-4" />Back to attendance</SecondaryButton>
          : <div className="flex flex-wrap gap-2"><AttendanceExportButton /><SecondaryButton onClick={() => go("upload")}><Upload className="h-4 w-4" />Upload</SecondaryButton></div>)} />
      {tab !== "upload" && tabs.length > 0 && <Tabs tabs={tabs} value={tab} onChange={go} />}
      {tab === "list" && <AttendanceList key={`${q.get("emp")}${q.get("month")}`} manager initialEmp={q.get("emp") ?? ""} initialMonth={/^\d{4}-\d{2}$/.test(q.get("month") ?? "") ? q.get("month")! : undefined} />}
      {tab === "mine" && <><AttUpdateBanner /><MyPaidLeaves /><AttendanceList key={`mine${q.get("month")}`} manager={false} initialMonth={/^\d{4}-\d{2}$/.test(q.get("month") ?? "") ? q.get("month")! : undefined} /></>}
      {tab === "upload" && <AttendanceUpload />}
      {tab === "paid" && <PaidLeaves />}
      {tab === "salary" && isAdmin && <SalarySheet />}
      {tab === "travel" && <TravelAllowance />}
    </div>
  );
}

export default function AttendancePage() {
  return <Suspense fallback={<Loading />}><AttendanceInner /></Suspense>;
}
