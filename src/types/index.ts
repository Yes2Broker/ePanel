/** A department name from Lists (any name; logic uses departmentRole). */
export type Department = string;
export type Role = "Employee" | "HR" | "Admin";
export type EmploymentStatus = "Active" | "Inactive";

export interface Employee {
  id: string;
  name: string;
  email: string;
  mobile: string;
  department: Department;
  role: Role;
  designation: string;
  salary: number;
  joiningDate: string;
  manager: string;
  status: EmploymentStatus;
  weekOff: number | null; // ISO weekday 1 = Monday ... 7 = Sunday; null = no weekly off
  /** Lists ids (null = old text not in Lists yet) and the department's fixed meaning (sales / tech / hr / admin / management). */
  departmentId?: string | null; designationId?: string | null; departmentRole?: string;
  /** Rate per km for the travel allowance (Admin only sees it). */ kmRate?: number;
}

export const MODULE_KEYS = [
  "attendance",
  "normalReport",
  "soleSelling",
  "builderData",
  "builderManage",
  "analytics",
  "leave",
  "assist",
  "leaderboard",
  "lists",
  "closuresView",
  "closuresEdit",
  "cpl",
  "meetingHost",
  "meetingShort",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];
export type Permissions = Record<ModuleKey, boolean> & {
  /** Site Visits register: Admin, or anyone in a visit group (not a Permissions switch). */ siteVisits?: boolean;
};

export interface EmployeeDashboard {
  recentReports: { id: string; date: string; type: SalesReportType; title: string }[];
  reportFiledToday: boolean;
  month?: { reports: number; leads: number; calls: number };
}

export interface EmployeeStat {
  employee: Employee;
  reportsThisMonth: number;
}

export interface AdminDashboard {
  totalEmployees: number;
  activeEmployees: number;
  reportsToday: number;
  pendingReports: number;
  reportsThisMonth?: number;
  recentReports?: { id: string; date: string; employeeName: string; title: string }[];
  employeeStats: EmployeeStat[];
}

/** One "Customise dashboard" row, in display order. */
export interface DashboardItem { id: string; on: boolean }
export interface SavedDashboard { layout: DashboardItem[]; preset: string }

// ---------------------------------------------------------------------------
// Attendance — see supabase/attendance.sql
// ---------------------------------------------------------------------------
export type AttStatus = "Present" | "Absent" | "Weekoff" | "Paid Leave";

export interface AttDay {
  date: string;
  in: string | null;
  out: string | null;
  minutes: number | null;
  status: AttStatus;
  note: string;
  late: boolean;
  shortDay: boolean;
  lateHalf: boolean;
  edited: boolean;
  source: "etimeoffice" | "template" | "history" | "manual" | null;
  hasRow: boolean;
}

export interface AttSummary {
  daysInMonth: number;
  days: number;
  present: number;
  /** Absent shown = absent days − weekly-off working (script.js "unpaid leave"). */
  absent: number;
  absentDays: number;
  /** Days worked on the person's own weekly off, capped at the absent days. */
  weekoffWorked: number;
  weekoff: number;
  paidLeave: number;
  lates: number;
  latesCounted: number;
  lateHalves: number;
  lateDeduction: number;
  shortDays: number;
  netPayable: number;
  lastDay: string | null;
}

/** Only ever present for an Admin (the database leaves it out for everyone else). */
export interface AttSalary { monthly: number; final: number }

export interface AttMonth {
  employee: PersonRef & { weekOff: number | null };
  month: string;
  summary: AttSummary;
  salary: AttSalary | null;
  days: AttDay[];
}

export interface AttTeamMonthRow { employee: PersonRef; summary: AttSummary; salary: AttSalary | null }
export interface AttTeamDayRow { employee: PersonRef; day: AttDay | null }
export interface AttChange { at: string; by: string | null; field: string; old: string | null; new: string | null }

export interface AttImportResult {
  dry: boolean;
  rows: number;
  from: string | null;
  to: string | null;
  future: number;
  unmatched: { code: string; name: string | null; rows: number }[];
  errors: { row: number; message: string }[];
  errorCount: number;
  people: { employee: PersonRef; days: number; present: number; absent: number; weekoff: number; paidLeave: number; late: number; short: number; kept: number; from: string; to: string }[];
  comparison: { employee: PersonRef; date: string; in: string | null; out: string | null; sheetLate: string; sheetHalf: string; late: string; half: string }[];
  added: number;
  updated: number;
  kept: number;
  unchanged: number;
}

export interface AttDashboard {
  mine: AttSummary | null;
  team: { date: string; present: number; late: number; absent: number; onLeave: number } | null;
}

// ---------------------------------------------------------------------------
// Daily reports (Normal + Sole Selling) — see supabase/reports.sql
// ---------------------------------------------------------------------------
export type SalesReportType = "Normal" | "Sole Selling";

export interface Project {
  id: string;
  name: string;
  status: "Active" | "Closed";
  people?: number;
  reports?: number;
}

export interface ReportOption {
  type: SalesReportType;
  projectId: string | null;
  projectName: string | null;
  title: string;
  todayReportId: string | null;
}

export interface ReportTotals {
  leads: number;
  calls: number;
  positive: number;
  scheduled: number;
  done: number;
  tokens: number;
  walkIn: number;
  /** Site Visit Done + Walk In Done (both conversions use it). */ totalDone: number;
  siteVisitConversion: string;
  closureConversion: string;
}

export interface SalesReportRow {
  id: string;
  /** Filed on a later day than the report date. */
  filedLate?: boolean;
  filedOn?: string;
  employeeId: string;
  employeeName: string;
  date: string;
  type: SalesReportType;
  projectId: string | null;
  projectName: string | null;
  title: string;
  leads: number;
  calls: number;
  positive: number;
  scheduled: number;
  done: number;
  tokens: number;
  walkIn: number;
  source: "panel" | "import";
  submittedAt: string;
  editableUntil: string;
  updatedAt: string | null;
  canEdit?: boolean;
}

export interface SalesReportDetail extends SalesReportRow {
  today: ReportTotals;
  mtd: ReportTotals;
  doneVisits: { client: string; time: string; kind: string }[];
  walkIns: string[];
  scheduledDetails: { client: string; date: string; rescheduleDate: string | null; status: string }[];
  submittedByName: string | null;
  updatedByName: string | null;
  changeCount: number;
  canEdit?: boolean;
}

export interface ReportChange {
  at: string;
  by: string | null;
  field: string;
  old: string | null;
  new: string | null;
}

export type VisitActionType = "done" | "reschedule" | "cancel";

export interface ReportFormData {
  existingReportId?: string;
  employee: { id: string; name: string };
  type: SalesReportType;
  project: Project | null;
  title: string;
  date: string;
  isToday: boolean;
  nowTime: string;
  /** New reports: earliest day an employee may file (null for HR/Admin) and days already filed this month. */
  minDate?: string | null;
  filledDates?: string[];
  report: SalesReportRow | null;
  scheduled: { id: string; client: string; date: string; locked: boolean }[];
  todayVisits: {
    id: string; client: string; visitDate: string; rescheduleDate: string | null; bookedOn: string; bookedHere: boolean; overdue: boolean;
    action: { action: VisitActionType; time: string | null; date: string | null; reason: string | null; frozen: boolean } | null;
  }[];
  futureVisits: { id: string; client: string; date: string }[];
  futureDone: { visitId: string; time: string; frozen: boolean }[];
  walkIns: string[];
}

export interface ReportPayload {
  leads: number;
  calls: number;
  positive: number;
  tokens: number;
  scheduledCount?: number;
  doneCount?: number;
  walkInCount?: number;
  scheduled: { id?: string; tempId?: string; client: string; date: string }[];
  actions: { visitId?: string; tempId?: string; action: VisitActionType; time?: string; date?: string; reason?: string }[];
  futureDone: { visitId: string; time: string }[];
  walkIns: string[];
}

export interface TeamSummaryGroup {
  type: SalesReportType;
  projectId: string | null;
  title: string;
  // off: "On leave" | "Half-day leave" | "Weekly off" on the summary date, else null.
  rows: { employeeId: string; employeeName: string; filedToday: boolean; off?: string | null; today: ReportTotals; mtd: ReportTotals }[];
  totals: { today: ReportTotals; mtd: ReportTotals };
}

// ---------------------------------------------------------------------------
// Leave — see supabase/leave.sql
// ---------------------------------------------------------------------------
export type LeaveKind = "Leave";
export type LeaveStatus = "Pending" | "Approved" | "Rejected" | "Cancelled";
export interface PersonRef { id: string; name: string; department: Department; role: Role }

export interface LeaveApplication {
  id: string;
  employee: PersonRef;
  kind: LeaveKind;
  start: string;
  end: string;
  half: "first" | "second" | null;
  reason: string;
  days: number;
  dayList: { date: string; portion: number }[];
  status: LeaveStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  cancelledFrom: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  cancelNote: string | null;
  createdAt: string;
  attachment: { name: string; mime: string; size: number } | null;
  canCancel: boolean;
  canCancelRemaining: boolean;
  canDecide: boolean;
  // Approver list only
  warnings?: string[];
  taken?: { month: number; year: number };
  visitChanges?: string[];
}

export interface LeaveOverview {
  today: string;
  canApply: boolean;
  weekOff: number | null;
  stats: { month: number; year: number };
  applications: LeaveApplication[];
}

export interface LeaveVisit {
  id: string;
  client: string;
  date: string;
  type: SalesReportType;
  title: string;
  colleagues: { id: string; name: string }[];
}

export interface LeavePreview {
  days: { date: string; portion: number }[];
  total: number;
  skipped: number;
  visits: LeaveVisit[];
}

export interface LeaveDashboard {
  nextLeave: LeaveApplication | null;
  myPending: number;
  onLeaveToday: { id: string; name: string; portion: number }[] | null;
  pendingApprovals: number | null;
}

// ---------------------------------------------------------------------------
// Notifications — see supabase/notifications.sql
// ---------------------------------------------------------------------------
export interface AppNotification { id: number; type: string; title: string; body: string; link: string | null; createdAt: string; read: boolean }
export interface NotificationList { unread: number; items: AppNotification[] }

// ---------------------------------------------------------------------------
// Paid leaves given by HR/Admin (Attendance → Paid Leaves) — see supabase/attendance.sql
// ---------------------------------------------------------------------------
export type PaidLeaveScope = "all" | "departments" | "employees";
export interface PaidLeaveInput {
  from: string;
  to: string;
  reason: string;
  halfDay: boolean;
  scope: PaidLeaveScope;
  departments: string[];
  employees: string[];
}
export interface PaidLeave extends Omit<PaidLeaveInput, "employees"> {
  id: string;
  employees: PersonRef[];
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
}
export interface PaidLeaveDay { employeeId: string; date: string; reason: string; halfDay: boolean }

// ---------------------------------------------------------------------------
// SIMs & Emails (company SIM cards and email accounts) — see supabase/assets.sql
// ---------------------------------------------------------------------------
export type AssetKind = "sim" | "email";
export type AssetStatus = "Assigned" | "Idle" | "Blocked";
export interface Asset {
  id: string;
  kind: AssetKind;
  label: string; // SIM number or email address
  type: string; // operator or provider
  status: AssetStatus;
  employee: { id: string; name: string; status: string } | null;
  since: string | null;
  note: string;
}
export interface AssetInput { label: string; type: string; status: AssetStatus; employeeId: string; since: string; note: string }

// ---------------------------------------------------------------------------
// Builder Data — see supabase/builder.sql. Sensitive fields (owner, contactPhone,
// brokeragePct, payoutPlan, saleDeed) only come back for "Builder Data – manage".
// ---------------------------------------------------------------------------
export const UNIT_TYPES = ["1 BHK", "2 BHK", "2.5 BHK", "3 BHK", "4 BHK", "5 BHK", "Shop", "Showroom", "Office", "Bungalow", "Plot", "Penthouse"] as const;
export const BUILDER_STATUSES = ["Under Construction", "Ready to Move", "New Launch"] as const;
export interface BuilderUnit {
  id?: string;
  type: string;
  size: number | null;
  sizeUnit: "sq.ft" | "sq.yrd";
  total: number;
  available: number;
  pricePerUnit: number | null;
  boxPrice: number | null;
  saleDeed?: number | null;
}
export interface BuilderProject {
  id: string;
  name: string;
  category: "Residential" | "Commercial";
  city: string;
  locality: string;
  subLocality: string;
  amenities: number | null;
  floors: number | null;
  blocks: number | null;
  parkingPerUnit: number | null;
  status: string;
  possession: string | null;
  rera: boolean;
  builder: string;
  contactName: string;
  remark: string;
  soldOut: boolean;
  message: string;
  createdAt: string;
  updatedAt: string;
  units: BuilderUnit[];
  owner?: string;
  contactPhone?: string;
  brokeragePct?: number | null;
  payoutPlan?: string;
}
export interface BuilderList {
  canManage: boolean;
  canAddLocality: boolean;
  projects: BuilderProject[];
  localities: { city: string; name: string }[];
}

// Leaderboard (monthly race: site visits done + closures)
export interface LbPlayer {
  id: string; name: string; designation: string; visits: number; closures: number;
  rankVisits: number | null; rankClosures: number | null; prevVisits: number | null; prevClosures: number | null;
  titles: number; streak: boolean; me: boolean;
  /** The same day last week (null in the month's first week). */
  weekRankVisits: number | null; weekRankClosures: number | null; weekVisits: number | null; weekClosures: number | null;
  /** Consecutive weeks with a report on every working day. */ streakWeeks: number;
}
export interface LbWinner { category: "visits" | "closures"; id: string; name: string; designation: string; value: number; me: boolean }
export interface Leaderboard {
  month: string; live: boolean; daysLeft: number; endsAt: string; minMonth: string; racing: boolean;
  players: LbPlayer[]; winners: LbWinner[]; hall: { month: string; winners: LbWinner[] }[];
  goals: { visits: number | null; closures: number | null }; canSetGoal: boolean;
}
export interface LbBanner {
  champions: { month: string; winners: LbWinner[] } | null;
  race: { visits: number; closures: number; rankVisits: number | null; rankClosures: number | null; players: number;
    visitsToNext: number | null; closuresToNext: number | null; daysLeft: number } | null;
}
// Hot clients (customers expected to close soon)
export type HotStatus = "Active" | "Closed-Won" | "Lost";
export type HotTemp = "Hot" | "Warm";
export interface HotClient {
  id: string; employeeId: string; employeeName: string; name: string; phone: string;
  projectId: string | null; project: string; expectedDate: string; remarks: string; status: HotStatus; temperature: HotTemp;
  createdAt: string; updatedAt: string | null; closedOn: string | null;
}
/** Sent to save: a new client (no id) or the changed fields of an existing one. */
export interface HotClientInput {
  id?: string; employeeId?: string; name?: string; phone?: string; projectId?: string | null; project?: string;
  expectedDate?: string; remarks?: string; status?: HotStatus; temperature?: HotTemp;
}
export interface HotReportBlock {
  active: { name: string; project: string; expectedDate: string; remarks: string; temperature: HotTemp }[];
  won: { name: string; project: string }[]; lost: { name: string; project: string }[];
}
export interface HotChange { field: string; old: string | null; new: string | null; by: string | null; at: string }

// Site Visits register (separate from Daily Reports)
export const SV_SOURCES = ["Walk In", "Facebook/Digital Marketing", "Housing", "99 Acres", "Magicbricks", "Paid Data", "Channel Partner", "Reference", "Call Received", "Other Paid"] as const;
export const SV_TYPES = ["First visit", "Revisit", "Closure meeting", "Booking", "Rent"] as const;
export interface SvGroup { id: string; name: string; leaderId: string; leaderName: string; allProjects?: boolean; /** Kilometre input (travel allowance). */ kmEnabled?: boolean; members: { id: string; name: string }[];
  /** "Travelled by" choices (km groups only): every active employee. */ travellers?: { id: string; name: string }[]; projects: { id: string | null; name: string }[] }
export interface SvMeta {
  manager: boolean; myGroupId: string | null; leaderOf: string | null; groups: SvGroup[];
  /** Every group I am in / lead (many-to-many, sv_groups_multi.sql). */ myGroupIds?: string[]; leaderOfIds?: string[];
  employees: { id: string; name: string; groupIds?: string[] }[];
}
export interface SvVisit {
  id: string; groupId: string | null; group: string; date: string; doneById: string | null; doneBy: string;
  customer: string; mobile: string; phoneVisible: boolean; locationId: string | null; locality: string; projectIds: string[]; projects: string[];
  sourceId: string | null; source: string; typeId: string | null; type: string; typeRole: string; notInLists: string[]; remarks: string; canEdit: boolean;
  /** Travel allowance (km groups): km, the saved rate and km x rate. */ km: number | null; ratePerKm: number | null; amount: number | null;
  /** Km groups: who travelled (gets the km and allowance; defaults to Visit done by). */ travelledById?: string | null; travelledBy?: string | null;
  /** Old imported visit (may have no employee: "Others"; no km rule). */ imported?: boolean;
}
export interface SvRowInput {
  id?: string; date: string; doneById: string | null; doneByName: string; customer: string; mobile: string;
  locationId: string | null; projectIds: string[]; sourceId: string | null; typeId: string | null; remarks: string;
  /** Kilometres as typed (km groups only). */ km?: string;
  /** Km groups: who travelled; null = the "Visit done by" person. */ travelledById?: string | null;
}
export type SvLookup = Record<string, { last: { id: string; date: string; doneBy: string; group: string }; visits: { id: string; date: string; projectIds: string[] }[] }>;
export interface SvGroupInput { id?: string; name: string; leaderId: string; memberIds: string[]; allProjects: boolean; kmEnabled: boolean; projects: { id: string | null; name: string }[] }

// Lists (supabase/lists.sql): the one source of names.
export const LIST_KINDS = ["project", "location", "source", "visit_type", "department", "designation"] as const;
export type ListKind = (typeof LIST_KINDS)[number];
export interface ListItem { id: string; name: string; active: boolean; role: string | null; used?: number; /** Projects: usual Location (Lists id). */ locationId?: string | null }
export type ListOptions = Record<ListKind, ListItem[]>;
export interface ListPage { items: ListItem[]; unlinked: { name: string; used: number }[] }

// Travel allowance (supabase/travel_allowance.sql)
export interface TaRow {
  /** The "Visit done by" person, when someone else travelled (employee = who travelled). */ doneBy?: string;
  /** "Extra" = kilometres added by Admin / HR (builder meeting etc.); customer holds the reason. */ kind?: "Visit" | "Extra"; reason?: string; id: string; date: string; employeeId: string | null; employee: string; group: string; customer: string; projects: string[]; km: number; rate: number; amount: number }
export interface TaMonth {
  admin: boolean; rows: TaRow[]; total: number; employees: { id: string; name: string }[];
  /** Admin / HR: add, edit and delete extra kilometres (supabase/ta_extra_km.sql). */ canAddKm?: boolean;
  extras?: TaExtra[]; projects?: { id: string; name: string }[];
}
/** An extra kilometre entry (Admin / HR manage list). */
export interface TaExtra { id: string; date: string; employeeId: string; employee: string; projectId: string; project: string; km: number; reason: string; rate: number | null; amount: number | null; addedBy: string | null }
export interface TaExtraInput { id?: string; date: string; employeeId: string; projectId: string; km: string; reason: string }

// Closures (supabase/closures.sql)
export const PROPERTY_KINDS = ["Flat", "Bungalow", "Row House", "Villa", "Penthouse", "Shop", "Office", "Showroom", "Plot", "Land", "Warehouse", "Other"] as const;
export interface Closure {
  id: string; fullName: string; mobile: string;
  projectId: string | null; projectText: string; project: string; propertyFor: "Buy" | "Rent"; property: string; propertyType: string;
  locationId: string | null; location: string; closureDate: string; sourceId: string | null; source: string;
  /** owner: the name to show ("Others" when the employee is inactive or missing); ownerId is always the real id. */
  ownerId: string | null; owner: string;
  /** Lead creation date. */ createdDate: string; visitedProjectsText: string; remarks: string; imported: boolean;
}
export interface ClosureList { canEdit: boolean; rows: Closure[]; owners: { id: string; name: string }[] }

// Performance (supabase/performance.sql): fortnights 1-15 and 16-month end.
export interface PerfPeriod { start: string; end: string; label: string; current?: boolean; to?: string }
export interface PerfRow {
  id: string; name: string;
  /** Daily Reports: Fresh Leads Received. */ newLeads: number;
  /** Last CRM upload; null = nothing uploaded yet. */ totalLeads: number | null; activeLeads: number | null;
  /** Hot clients now (Active + Hot). */ hotClients: number; calls: number;
  /** Daily Reports: Site Visit Done, Walk In Done and their sum. */ siteVisits: number; walkIn: number; totalVisits: number;
  revisits: number; converted: number; visitRate: string; revisitRate: string; closureRate: string;
  rank: number; prevRank: number | null; move: number | null;
}
export interface PerfAward { key: "closer" | "visits" | "revisits"; title: string; id: string; name: string; value: number }
export interface PerfReport { /** "month" = the monthly report (performance_monthly.sql) */ kind?: "month"; period: PerfPeriod; previous: PerfPeriod; periods: PerfPeriod[]; rows: PerfRow[]; awards: PerfAward[]; note: string; crm: PerfCrm | null }
export interface PerfCrm { asOf: string; total: number }
export interface CrmMatch extends PerfCrm { matched: { employeeId: string; name: string; owners: string; leads: number }[]; unmatched: { owner: string; leads: number }[] }
/** Lists page: last CRM data upload (crm_data.sql). */
export interface CrmDataInfo { perf: { at: string; total: number; by: string | null } | null; cpl: { at: string; total: number; dated: boolean; by: string | null } | null }
export interface CrmSettings { inactive: string[]; aliases: { alias: string; employeeId: string }[]; people: { id: string; name: string }[]; last: CrmMatch }
export interface PerfMine { period: PerfPeriod; of: number; row: Omit<PerfRow, "id" | "name"> }

// WhatsApp reports (supabase/whatsapp.sql), Admin only.
export interface WaSettingsForm {
  dailyOn: boolean; fortnightOn: boolean; dailyTemplate: string; fortnightTemplate: string;
  dailyEmployees: string[]; dailyNumbers: string[]; fortnightEmployees: string[]; fortnightNumbers: string[];
}
export interface WaLogRow { id: string; at: string; report: "daily" | "fortnight"; date: string; kind: "scheduled" | "test"; recipients: number; status: string; response: string | null; error: string | null }
export interface WaSettings extends WaSettingsForm { myMobile: boolean; people: { id: string; name: string; hasMobile: boolean }[]; log: WaLogRow[] }

/** Cost Per Lead page (cost_per_lead.sql). */
export interface CplSubscription {
  id: string; sourceId: string; platform: string; cost: number; projects: number; validityDays: number;
  activationDate: string; validityMonths: number; endDate: string; used: number; costPerProject: number;
  status: "Upcoming" | "Active" | "Expired"; leads: number; cpl: number | null;
}
export interface CplProject {
  id: string; name: string; subscriptionId: string; sourceId: string; platform: string; activationDate: string; terminationDate: string; fixedEnd: boolean;
  cost: number; status: "Upcoming" | "Active" | "Ended"; leads: number; cpl: number | null;
  /** Leads per creation date (yyyy-mm-dd) inside its dates; undated = rows with no date (counted always). */ byDate: Record<string, number>; undated: number;
}
export interface CplData {
  today: string;
  platforms: { id: string; name: string }[];
  summary: { sourceId: string; platform: string; cost: number; subscriptions: number; used: number; total: number; leads: number; cpl: number | null }[];
  subscriptions: CplSubscription[];
  projects: CplProject[];
  /** Every project name in the last CRM upload. */ crmProjects: string[];
  upload: { uploadedAt: string; totalRows: number; dated: boolean; by: string | null; unmatched: { source: string; leads: number }[] } | null;
  aliases: { crmName: string; sourceId: string; platform: string }[];
  /** Other CRM spellings of a listed project. */ projectAliases: { crmName: string; target: string }[];
}
export interface CplSubscriptionInput { sourceId: string; cost: string; projects: string; validityDays: string; activationDate: string; validityMonths: string }

// Morning Meeting — see supabase/meeting.sql
export interface MeetingRosterRow {
  id: string; name: string; groups: string[]; off: string | null; answered: boolean;
  /** The host themself */ me?: boolean; /** Short form (no report) */ short?: boolean; absent?: boolean; /** Open To Do tasks */ todos?: number;
}
export interface MeetingTodo { id: string; task: string; due: string | null; addedOn: string; addedBy: string | null; doneAt: string | null; doneBy: string | null }
/** Everyone's own Meeting MoM page. */
export interface MeetingMine { today: string; id: string; name: string; short: boolean; /** This month's expected closures */ expected?: number | null; todos: MeetingTodo[]; meetings: { date: string; answers: MeetingAnswers }[] }
export interface MeetingState {
  today: string;
  me: { id: string; isHost: boolean; canSee: boolean };
  roster: MeetingRosterRow[] | null;
}
export interface MeetingAnswers { visits_today: number | null; builder_meeting: string; lead_quality: "" | "Good" | "Average" | "Poor"; lead_note: string; suggestion: string; requirements: string; remarks: string; absent?: boolean; updated_at?: string }
export interface MeetingPerson {
  id: string; name: string; date: string; groups: string[]; visitsDue: number; answers: MeetingAnswers | null;
  /** Short form: no report, only Remarks + To Do. */ short?: boolean; todos?: MeetingTodo[];
  /** Expected closures for this month (stays until the host changes it; a new month is blank). */ expected?: number | null;
  prevReportDate: string | null;
  prevReports: { id: string; title: string; leads: number; calls: number; positive: number; scheduled: number; done: number; walkIn: number; tokens: number;
    mtdTokens?: number; visits?: { client: string; time: string }[]; scheduledList?: { client: string; date: string; rescheduleDate: string | null; status: string }[] }[];
  prevMeetingDate: string | null; prevAnswers: MeetingAnswers | null;
}
export interface MeetingMom {
  date: string; today: string; notes: string; notesBy: string | null; notesAt: string | null; host: string | null; startedAt: string | null; endedAt: string | null;
  days: string[];
  people: { id: string; name: string; groups: string[]; off: string | null; joinedAt: string | null; answers: MeetingAnswers | null; absent?: boolean; expected?: number | null; todos?: { task: string; due: string | null; done: boolean }[] }[];
}

/** Daily Reports -> Site visits (report_visits.sql). type: a "Site visit done" or a Sole Selling walk-in. */
export interface ReportVisit { id: string; date: string; employeeId: string; employee: string; report: string; client: string; time: string | null; type: "Visit" | "Walk-in"; reportId: string | null }
