import { ASSIST_ENABLED } from "@/lib/features";
import { ModuleKey, Role } from "@/types";

export const DEPARTMENTS = ["Sales", "Tech", "HR", "Admin", "Management"] as const;
export const ROLES = ["Employee", "HR", "Admin"] as const;
// ISO weekday numbers, as stored in employees.week_off.
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export function weekOffLabel(weekOff: number | null) {
  return weekOff ? WEEKDAYS[weekOff - 1] : "None";
}


// adminOnly: can only be switched on for employees whose role is Admin
// (the database enforces this too).
// managerOnly: HR / Admin only.
// forcedFor: always on for these roles (the database enforces it too).
export const MODULES: { key: ModuleKey; label: string; comingSoon?: boolean; adminOnly?: boolean; managerOnly?: boolean; forcedFor?: Role[] }[] = [
  { key: "attendance", label: "Attendance" },
  { key: "normalReport", label: "Normal Daily Report" },
  { key: "soleSelling", label: "Sole Selling Daily Report" },
  { key: "builderData", label: "Builder Data" },
  { key: "builderManage", label: "Builder Data – manage" },
  { key: "analytics", label: "Analytics", adminOnly: true },
  { key: "leave", label: "Leave" },
  { key: "assist", label: "Y2B Assist", comingSoon: !ASSIST_ENABLED },
  { key: "leaderboard", label: "Leaderboard" },
  { key: "lists", label: "Lists", adminOnly: true },
  { key: "closuresView", label: "Closures – view", forcedFor: ["HR", "Admin"] },
  { key: "closuresEdit", label: "Closures – add/edit", forcedFor: ["Admin"] },
  { key: "cpl", label: "Cost Per Lead" },
  { key: "meetingHost", label: "Morning Meeting – host" },
  { key: "meetingShort", label: "Morning Meeting – short form" },
];
