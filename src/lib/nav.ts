import {
  LayoutDashboard, CalendarCheck, FileText, User, Settings,
  Users, ShieldCheck, Building2, BarChart3, CalendarOff, Smartphone, Trophy, MapPin, ListChecks, Handshake, Award, IndianRupee, NotebookText, LucideIcon,
} from "lucide-react";
import { Employee, Permissions } from "@/types";
import { FEATURES, FeatureKey, featureForPath, isFeatureEnabled, pageAccess } from "@/lib/features";

export interface NavItem {
  href: string;
  label: string;
  short?: string; // label in the phone bottom bar, when shorter
  icon: LucideIcon;
  comingSoon?: boolean;
  external?: boolean; // another Yes2Broker site, opened in a new tab
}

const ANALYTICS_URL = "https://analytics.yes2broker.in/";

/** Every item this person may see, by name. Missing = not allowed. */
function itemsFor(user: Employee, permissions: Permissions | null) {
  const can = (key: keyof Permissions) => !!permissions?.[key];
  const isManager = user.role === "Admin" || user.role === "HR";
  const pages = pageAccess(user.role, permissions);

  // A switched-off feature is shown to everyone, marked "Coming soon". Once it's
  // switched on, the usual role/permission rule decides whether it appears.
  const feature = (key: FeatureKey, item: NavItem, allowed: boolean): NavItem | false =>
    isFeatureEnabled(key) ? allowed && item : { ...item, comingSoon: true };

  return {
    dashboard: { href: isManager ? "/admin" : "/dashboard", label: "Dashboard", icon: LayoutDashboard } as NavItem,
    employees: isManager && ({ href: "/admin/employees", label: "Employees", icon: Users } as NavItem),
    assets: pages.assets && ({ href: "/assets", label: "SIMs & Emails", short: "SIMs", icon: Smartphone } as NavItem),
    attendance: feature("attendance", { href: "/attendance", label: "Attendance", icon: CalendarCheck }, pages.attendance),
    reports: feature("reports", { href: "/reports", label: "Daily Reports", short: "Reports", icon: FileText }, pages.reports),
    leave: feature("leave", { href: "/leave", label: "Leave", icon: CalendarOff }, pages.leave),
    // Its own full-screen page, opened in a new tab (like Analytics).
    // Fortnight Performance report: Admin only for now (employees see their own row on the dashboard).
    performance: user.role === "Admin" && ({ href: "/performance", label: "Performance", icon: Award } as NavItem),
    // Cost Per Lead: the "Cost Per Lead" permission (off by default).
    // Morning Meeting (call in Google Meet): the host's side panel + MoM, host and Admin only.
    // Everyone: the host / Admin run the meeting here; everyone else sees their own meetings and To Do list.
    meetingMom: { href: "/meeting", label: "Meeting MoM", short: "MoM", icon: NotebookText } as NavItem,
    costPerLead: can("cpl") && ({ href: "/cost-per-lead", label: "Cost Per Lead", short: "CPL", icon: IndianRupee } as NavItem),
    closures: can("closuresView") && ({ href: "/closures", label: "Closures", icon: Handshake } as NavItem),
    siteVisits: !!permissions?.siteVisits && ({ href: "/site-visits", label: "Site Visits", short: "Visits", icon: MapPin } as NavItem),
    // Only with the "Leaderboard" permission (off by default).
    leaderboard: can("leaderboard") && ({ href: "/leaderboard", label: "Leaderboard", short: "Leaders", icon: Trophy, external: true } as NavItem),
    builderData: (can("builderData") || can("builderManage")) && ({ href: "/builder-data", label: "Builder Data", short: "Builder", icon: Building2 } as NavItem),
    analytics: user.role === "Admin" && can("analytics") && ({ href: ANALYTICS_URL, label: "Analytics", icon: BarChart3, external: true } as NavItem),
    lists: user.role === "Admin" && can("lists") && ({ href: "/lists", label: "Lists", icon: ListChecks } as NavItem),
    permissions: isManager && ({ href: "/admin/permissions", label: "Permissions", icon: ShieldCheck } as NavItem),
    profile: { href: "/profile", label: "Profile", icon: User } as NavItem,
    settings: { href: "/settings", label: "Settings", icon: Settings } as NavItem,
  };
}

const present = (items: (NavItem | false)[]) => items.filter((i): i is NavItem => !!i);

/** Desktop / tablet sidebar. */
export function navFor(user: Employee, permissions: Permissions | null): NavItem[] {
  const i = itemsFor(user, permissions);
  return present([i.dashboard, i.meetingMom, i.employees, i.assets, i.attendance, i.reports, i.siteVisits, i.closures, i.costPerLead, i.performance, i.leave, i.leaderboard, i.builderData, i.analytics, i.lists, i.permissions, i.profile, i.settings]);
}

/** The page groups, by job. Used by the sidebar and the phone "More" sheet. */
function groupsFor(i: ReturnType<typeof itemsFor>) {
  return [
    { label: "Home", items: present([i.dashboard]) },
    { label: "Sales", items: present([i.reports, i.siteVisits, i.closures, i.builderData, i.costPerLead]) },
    { label: "Team", items: present([i.attendance, i.leave, i.meetingMom, i.performance, i.leaderboard]) },
    { label: "Admin", items: present([i.employees, i.assets, i.permissions, i.lists, i.analytics]) },
  ];
}

/** Desktop sidebar, grouped by job. Groups the person has no pages in are left out. */
export function navSectionsFor(user: Employee, permissions: Permissions | null) {
  const i = itemsFor(user, permissions);
  return {
    sections: groupsFor(i).filter((s) => s.items.length),
    bottom: present([i.profile, i.settings]),
  };
}

/**
 * Phone bottom bar: up to four direct items plus "More" (a sheet with the rest,
 * Profile, Settings, Install app and Log out live in the avatar menu). Everyone gets Dashboard, Reports, Attendance and
 * Leave when they have them; HR and Admin find Employees at the top of More.
 */
export function bottomNavFor(user: Employee, permissions: Permissions | null): { bar: NavItem[]; more: NavItem[]; moreGroups: { label: string; items: NavItem[] }[] } {
  const i = itemsFor(user, permissions);
  const live = (item: NavItem | false) => !!item && !item.comingSoon && item;
  // Dashboard, Reports, Attendance, then Site Visits (or Leave when there are no visits).
  const bar = present([i.dashboard, live(i.reports), live(i.attendance), live(i.siteVisits) || live(i.leave)]);
  if (bar.length < 3) bar.push(i.profile);
  const inBar = new Set(bar.map((b) => b.href));
  const moreGroups = groupsFor(i).map((g) => ({ label: g.label, items: g.items.filter((m) => !inBar.has(m.href)) })).filter((g) => g.items.length);
  return { bar, more: moreGroups.flatMap((g) => g.items), moreGroups };
}

export function isActivePath(item: NavItem, pathname: string) {
  if (item.external) return false;
  // Dashboards must match exactly, otherwise "/admin" would also light up on /admin/employees.
  if (item.href === "/admin" || item.href === "/dashboard") return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** Short title for the phone top bar. */
export function pageTitle(pathname: string): string {
  if (pathname.startsWith("/reports/fill")) return "New report";
  if (pathname.startsWith("/reports/edit")) return "Edit report";
  if (pathname.startsWith("/reports/import")) return "Import old data";
  if (pathname.startsWith("/leave")) return "Leave";
  if (pathname.startsWith("/attendance")) return "Attendance";
  const feature = featureForPath(pathname) ?? (pathname.startsWith("/coming-soon/") ? (pathname.split("/")[2] as FeatureKey) : null);
  if (feature && FEATURES[feature]) return FEATURES[feature].label;
  const titles: [string, string][] = [
    ["/admin/employees", "Employees"], ["/assets", "SIMs & Emails"], ["/builder-data", "Builder Data"], ["/site-visits", "Site Visits"], ["/closures", "Closures"], ["/cost-per-lead", "Cost Per Lead"], ["/meeting", "Meeting MoM"], ["/performance", "Performance"], ["/lists", "Lists"], ["/admin/permissions", "Permissions"], ["/admin", "Dashboard"],
    ["/dashboard", "Dashboard"], ["/profile", "Profile"], ["/settings", "Settings"],
  ];
  return titles.find(([p]) => pathname === p || pathname.startsWith(`${p}/`))?.[1] ?? "Yes2Broker";
}
