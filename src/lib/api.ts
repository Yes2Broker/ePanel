import { supabase } from "@/lib/supabase";
import {
  AdminDashboard, Employee, EmployeeDashboard, ModuleKey, Permissions, DashboardItem, SavedDashboard,
  Project, ReportOption, ReportFormData, ReportPayload,
  AttMonth, AttTeamMonthRow, AttTeamDayRow, AttDay, AttChange, AttImportResult, AttDashboard, PersonRef,
  SalesReportDetail, SalesReportRow, ReportChange, TeamSummaryGroup, SalesReportType,
  LeaveOverview, LeavePreview, LeaveApplication, LeaveDashboard, NotificationList,
  PaidLeave, PaidLeaveInput, PaidLeaveDay, Asset, AssetInput, AssetKind, BuilderList, SvMeta, SvVisit, SvRowInput, SvLookup, SvGroupInput, TaMonth, PerfReport, PerfMine, CrmMatch, CrmSettings, CrmDataInfo, CplData, CplSubscriptionInput, MeetingState, MeetingPerson, MeetingMom, MeetingMine, WaSettings, WaSettingsForm, ClosureList, ListOptions, ListKind, ListPage, Leaderboard, LbBanner,
  HotClient, HotClientInput, HotReportBlock, HotChange, ReportVisit, TaExtraInput,
} from "@/types";

/**
 * Every call to the database goes through this file. Each function maps
 * 1:1 to a Postgres function in supabase/functions.sql; the session token
 * is attached automatically.
 */

export class ApiError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

let sessionToken: string | null = null;
let onSessionExpired: (() => void) | null = null;

export function setSessionToken(token: string | null) {
  sessionToken = token;
}

export function setSessionExpiredHandler(handler: (() => void) | null) {
  onSessionExpired = handler;
}

// Read-only calls: identical ones made at the same moment (several parts of a
// page asking for the employee list, say) share one request.
const READS = new Set([
  "list_employees", "get_employee_permissions", "att_month", "att_team_days", "att_salary_sheet", "att_day_changes",
  "att_uploads", "att_dashboard", "att_my_updates", "att_checks", "list_projects", "get_employee_projects", "report_options", "report_form", "get_report",
  "report_history", "my_sales_reports", "list_sales_reports", "team_report_summary", "get_report_email_recipients",
  "list_employee_aliases", "leave_overview", "leave_preview", "leave_timeline", "leave_attachment",
  "leave_queue", "leave_dashboard", "employee_dashboard", "admin_dashboard", "notifications_list", "notification_prefs_get",
  "get_report_reminders", "get_report_reminder_time", "get_visit_reminder", "paid_leave_list", "paid_leave_days", "my_paid_leaves",
]);
const pending = new Map<string, Promise<unknown>>();

function rpc<T>(fn: string, args: Record<string, unknown> = {}, withToken = true): Promise<T> {
  if (!READS.has(fn)) return call<T>(fn, args, withToken);
  const key = `${sessionToken}|${fn}|${JSON.stringify(args)}`;
  let p = pending.get(key) as Promise<T> | undefined;
  if (!p) {
    p = call<T>(fn, args, withToken);
    pending.set(key, p);
    p.finally(() => pending.delete(key)).catch(() => {});
  }
  return p;
}

// Actions that may notify someone: right after one, ask the server to send
// the pushes at once (the every-30-minute cron is only the backup).
const NOTIFIES = new Set([
  "leave_apply", "leave_decide", "leave_cancel", "att_set_day", "att_import", "att_delete_upload", "att_mark_checked",
  "save_sales_report", "save_sales_report_hot", "delete_sales_report", "convert_sales_report", "notify_test",
]);

function sendPushesNow() {
  fetch("/api/push/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: sessionToken }), keepalive: true })
    .catch(() => {});
  window.dispatchEvent(new Event("notifications-changed"));
}

async function call<T>(fn: string, args: Record<string, unknown>, withToken: boolean): Promise<T> {
  const { data, error } = await supabase.rpc(fn, withToken ? { p_token: sessionToken, ...args } : args);
  if (error) {
    // 28000 = invalid/expired session (raised by private.session_employee)
    if (error.code === "28000") onSessionExpired?.();
    throw new ApiError(error.message, error.code);
  }
  if (NOTIFIES.has(fn) && !(fn === "att_import" && args.p_dry)) sendPushesNow();
  return data as T;
}

interface SessionPayload {
  token: string;
  employee: Employee;
  permissions: Permissions;
  /** Saved "Customise dashboard" layout; absent/null = the role default. */
  dashboard?: SavedDashboard | null;
}

type EmployeeInput = Omit<Employee, "salary"> & { salary: number | ""; simId?: string; emailId?: string };

/** Until supabase/assets.sql is (re-)run the *_with_assets functions don't exist: save without assigning. */
function withAssetsFallback<T>(call: Promise<T>, plain: () => Promise<T>) {
  return call.catch((err) => { if (err instanceof ApiError && err.code === "PGRST202") return plain(); throw err; });
}

export const api = {
  // Auth
  login: (email: string, password: string) =>
    rpc<SessionPayload | null>("login_employee", { p_email: email, p_password: password }, false),
  logout: () => rpc<void>("logout_employee"),
  me: () => rpc<Omit<SessionPayload, "token">>("get_me"),
  changePassword: (current: string, next: string) =>
    rpc<void>("change_my_password", { p_current: current, p_new: next }),

  // Employees (HR / Admin)
  listEmployees: () => rpc<Employee[]>("list_employees"),
  nextEmployeeId: () => rpc<string>("next_employee_id"),
  assetsList: () => rpc<{ sims: Asset[]; emails: Asset[] }>("assets_list"),
  assetSave: (kind: AssetKind, id: string | null, data: AssetInput) => rpc<string>("asset_save", { p_kind: kind, p_id: id, p_data: data }),
  assetAssign: (kind: AssetKind, id: string, employeeId: string) => rpc<void>("asset_assign", { p_kind: kind, p_id: id, p_emp: employeeId }),
  assetFree: (kind: AssetKind, id: string) => rpc<void>("asset_free", { p_kind: kind, p_id: id }),
  assetDelete: (kind: AssetKind, id: string) => rpc<void>("asset_delete", { p_kind: kind, p_id: id }),
  assetHistory: (kind: AssetKind, id: string) => rpc<{ employee: string | null; employeeId: string | null; from: string; to: string | null; by: string | null; endedBy: string | null }[]>("asset_history_list", { p_kind: kind, p_id: id }),
  employeeAssets: (id: string) => rpc<{ sims: string[]; emails: string[] }>("employee_assets", { p_emp: id }),
  builderList: () => rpc<BuilderList>("builder_list"),
  // Site Visits register (separate from Daily Reports)
  listOptions: () => rpc<ListOptions>("list_options"),
  listsGet: (kind: ListKind) => rpc<ListPage>("lists_get", { p_kind: kind }),
  listSave: (kind: ListKind, id: string | null, name: string) => rpc<string>("list_save", { p_kind: kind, p_id: id, p_name: name }),
  listSetActive: (kind: ListKind, id: string, active: boolean) => rpc<void>("list_set_active", { p_kind: kind, p_id: id, p_active: active }),
  listProjectSetLocation: (id: string, location: string | null) => rpc<void>("list_project_set_location", { p_id: id, p_location: location }),
  listMerge: (kind: ListKind, from: string, into: string) => rpc<number>("list_merge", { p_kind: kind, p_from: from, p_into: into }),
  svMeta: () => rpc<SvMeta>("sv_meta"),
  performanceReport: (start: string | null) => rpc<PerfReport>("performance_report", { p_start: start }),
  performanceNoteSave: (start: string, note: string) => rpc<void>("performance_note_save", { p_start: start, p_note: note }),
  performanceMonthReport: (month: string | null) => rpc<PerfReport>("performance_month_report", { p_month: month }),
  performanceMonthNoteSave: (month: string, note: string) => rpc<void>("performance_month_note_save", { p_month: month, p_note: note }),
  performanceMine: () => rpc<PerfMine | null>("performance_mine"),
  /** Admin: replace the CRM summary. Only (owner, status, count) rows, never a lead. */
  /** Lists page (Admin): one upload replaces Performance and Cost Per Lead lead counts together. */
  crmDataUpload: (perf: { owner: string; status: string; count: number }[], perfTotal: number, cpl: { source: string; project: string; date: string; count: number }[], cplTotal: number, dated: boolean) =>
    rpc<CrmMatch & { cplTotal: number; cplDated: boolean }>("crm_data_upload", { p_perf: perf, p_perf_total: perfTotal, p_cpl: cpl, p_cpl_total: cplTotal, p_dated: dated }),
  crmDataInfo: () => rpc<CrmDataInfo>("crm_data_info"),
  crmUpload: (rows: { owner: string; status: string; count: number }[], total: number) => rpc<CrmMatch>("crm_upload", { p_rows: rows, p_total: total }),
  waSettingsGet: () => rpc<WaSettings>("wa_settings_get"),
  waSettingsSave: (p: WaSettingsForm) => rpc<void>("wa_settings_save", { p }),
  cplGet: () => rpc<CplData>("cpl_get"),
  cplSubscriptionSave: (id: string | null, data: CplSubscriptionInput) => rpc<string>("cpl_subscription_save", { p_id: id, p_data: data }),
  cplSubscriptionDelete: (id: string) => rpc<void>("cpl_subscription_delete", { p_id: id }),
  cplProjectSave: (id: string | null, name: string, subscriptionId: string, activation: string, termination: string | null) =>
    rpc<string>("cpl_project_save", { p_id: id, p_name: name, p_subscription_id: subscriptionId, p_activation: activation, p_termination: termination }),
  cplProjectDelete: (id: string) => rpc<void>("cpl_project_delete", { p_id: id }),
  cplUpload: (rows: { source: string; project: string; date: string; count: number }[], total: number, dated: boolean) =>
    rpc<void>("cpl_upload", { p_rows: rows, p_total: total, p_dated: dated }),
  cplImport: (kind: "subscriptions" | "projects", rows: Record<string, string>[]) => rpc<number>("cpl_import", { p_kind: kind, p_rows: rows }),
  cplAliasSave: (crmName: string, sourceId: string | null) => rpc<void>("cpl_alias_save", { p_crm_name: crmName, p_source_id: sourceId }),
  // Morning Meeting (meeting.sql)
  meetingState: () => rpc<MeetingState>("meeting_state", { p_session: null, p_after: 0 }),
  meetingPerson: (employeeId: string, date: string) => rpc<MeetingPerson>("meeting_person", { p_emp: employeeId, p_date: date }),
  meetingReport: (reportId: string) => rpc<SalesReportDetail & { hot: HotReportBlock | null }>("meeting_report", { p_report_id: reportId }),
  meetingExpectedSet: (date: string, employeeId: string, closures: number | null) => rpc<void>("meeting_expected_set", { p_date: date, p_emp: employeeId, p_closures: closures }),
  meetingAnswerSave: (date: string, employeeId: string, data: Record<string, string>) => rpc<void>("meeting_answer_save", { p_date: date, p_emp: employeeId, p_data: data }),
  meetingMom: (date: string) => rpc<MeetingMom>("meeting_mom", { p_date: date }),
  meetingNotesSave: (date: string, notes: string) => rpc<void>("meeting_notes_save", { p_date: date, p_notes: notes }),
  meetingAbsentSet: (date: string, employeeId: string, absent: boolean) => rpc<void>("meeting_absent_set", { p_date: date, p_emp: employeeId, p_absent: absent }),
  meetingTodoAdd: (employeeId: string, task: string, due: string | null, date: string) => rpc<string>("meeting_todo_add", { p_emp: employeeId, p_task: task, p_due: due, p_date: date }),
  meetingTodoDone: (id: string, done: boolean) => rpc<void>("meeting_todo_done", { p_id: id, p_done: done }),
  meetingTodoDelete: (id: string) => rpc<void>("meeting_todo_delete", { p_id: id }),
  meetingMine: () => rpc<MeetingMine>("meeting_mine"),
  cplProjectAliasSave: (crmName: string, target: string | null) => rpc<void>("cpl_project_alias_save", { p_crm_name: crmName, p_target: target }),
  crmSettingsGet: () => rpc<CrmSettings>("crm_settings_get"),
  crmSettingsSave: (inactive: string[], aliases: { alias: string; employeeId: string }[]) => rpc<void>("crm_settings_save", { p_inactive: inactive, p_aliases: aliases }),
  closuresExportAnalytics: (owners: string[] | null) => rpc<{ rows: string[][]; filter: { id: string; label: string }[] }>("closures_export_analytics", { p_owners: owners }),
  /** Admin only: the page's client records for the Analytics "Hot & Warm Clients" sheet. */
  hotLeadsExportAnalytics: (users: string[] | null, statuses?: string[]) => rpc<{ rows: HotClient[]; filter: { id: string; label: string }[] }>("hot_leads_export_analytics", { p_users: users, p_statuses: statuses ?? null }),
  /** Admin only: [date, done by, customer, mobile, location, projects, source] per visit, oldest first. */
  svExportAnalytics: (groupIds: string[] | null) => rpc<{ rows: string[][]; filter: { id: string; label: string }[] }>("sv_export_analytics", { p_groups: groupIds }),
  closuresList: (from: string | null, to: string | null) => rpc<ClosureList>("closures_list", { p_from: from, p_to: to }),
  closureSave: (c: Record<string, unknown>) => rpc<string>("closure_save", { p: c }),
  travelAllowance: (month: string, employee: string | null) => rpc<TaMonth>("travel_allowance", { p_month: `${month}-01`, p_employee: employee }),
  /** Admin / HR: add or change extra kilometres (builder meeting etc.). */
  taExtraSave: (p: TaExtraInput) => rpc<string>("ta_extra_save", { p }),
  taExtraDelete: (id: string) => rpc<void>("ta_extra_delete", { p_id: id }),
  employeeKmRateSet: (id: string, rate: number) => rpc<void>("employee_km_rate_set", { p_id: id, p_rate: rate }),
  svList: (from: string | null, to: string | null) => rpc<SvVisit[]>("sv_visits_list", { p_from: from, p_to: to }),
  svHistory: (visitId: string) => rpc<SvVisit[]>("sv_history", { p_visit: visitId }),
  svLookup: (mobiles: string[]) => rpc<SvLookup>("sv_lookup", { p_mobiles: mobiles }),
  svSave: (groupId: string, rows: SvRowInput[], bulk: boolean) => rpc<number>("sv_visits_save", { p_group: groupId, p_rows: rows, p_bulk: bulk }),
  svDelete: (id: string) => rpc<void>("sv_visit_delete", { p_id: id }),
  svGroupSave: (g: SvGroupInput) => rpc<string>("sv_group_save", { p: g }),
  svGroupDelete: (id: string) => rpc<void>("sv_group_delete", { p_id: id }),
  leaderboard: (month: string | null) => rpc<Leaderboard>("leaderboard", { p_month: month ? `${month}-01` : null }),
  leaderboardBanner: () => rpc<LbBanner>("leaderboard_banner"),
  leaderboardGoalSet: (month: string, category: "visits" | "closures", target: number | null) =>
    rpc<void>("leaderboard_goal_set", { p_month: `${month}-01`, p_category: category, p_target: target }),
  builderSave: (id: string | null, data: Record<string, unknown>) => rpc<string>("builder_save", { p_id: id, p_data: data }),
  builderDelete: (id: string) => rpc<void>("builder_delete", { p_id: id }),
  builderSetAvailable: (unitId: string, available: number) => rpc<void>("builder_set_available", { p_unit: unitId, p_available: available }),
  localityAdd: (city: string, name: string) => rpc<void>("locality_add", { p_city: city, p_name: name }),
  createEmployee: (data: EmployeeInput, password: string) =>
    withAssetsFallback(rpc<Employee>("create_employee_with_assets", { p_data: data, p_password: password }),
      () => rpc<Employee>("create_employee", { p_data: data, p_password: password })),
  // simId / emailId: an idle company SIM / email to assign in the same save (supabase/assets.sql).
  updateEmployee: (id: string, data: EmployeeInput) => withAssetsFallback(rpc<Employee>("update_employee_with_assets", { p_id: id, p_data: data }),
    () => rpc<Employee>("update_employee", { p_id: id, p_data: data })),
  resetPassword: (id: string, password: string) =>
    rpc<void>("reset_employee_password", { p_id: id, p_new_password: password }),

  // Permissions (HR / Admin)
  getPermissions: (employeeId: string) => rpc<Permissions>("get_employee_permissions", { p_employee_id: employeeId }),
  setPermission: (employeeId: string, module: ModuleKey, enabled: boolean) =>
    rpc<void>("set_employee_permission", { p_employee_id: employeeId, p_module: module, p_enabled: enabled }),

  // Attendance (supabase/attendance.sql)
  attMonth: (employeeId: string | null, month: string) => rpc<AttMonth>("att_month", { p_emp: employeeId, p_month: month }),
  attTeamDays: (month: string, employeeId: string | null) => rpc<{ employee: PersonRef; day: AttDay }[]>("att_team_days", { p_month: month, p_emp: employeeId }),
  attSalarySheet: (month: string) => rpc<AttTeamMonthRow[]>("att_salary_sheet", { p_month: month }),
  attSetDay: (a: { employeeId: string; date: string; in: string; out: string; status: string; remark: string }) =>
    rpc<AttDay>("att_set_day", { p_emp: a.employeeId, p_date: a.date, p_in: a.in, p_out: a.out, p_status: a.status, p_remark: a.remark }),
  attDayChanges: (employeeId: string, date: string) => rpc<AttChange[]>("att_day_changes", { p_emp: employeeId, p_date: date }),
  attImport: (kind: string, rows: unknown[], map: Record<string, string>, fileName: string, dry: boolean) =>
    rpc<AttImportResult>("att_import", { p_kind: kind, p_rows: rows, p_map: map, p_file: fileName, p_dry: dry }),
  paidLeaves: (month: string | null) => rpc<PaidLeave[]>("paid_leave_list", { p_month: month ? `${month}-01` : null }),
  savePaidLeave: (id: string | null, data: PaidLeaveInput) => rpc<PaidLeave>("paid_leave_save", { p_id: id, p_data: data }),
  deletePaidLeave: (id: string) => rpc<void>("paid_leave_delete", { p_id: id }),
  paidLeaveDays: (month: string) => rpc<PaidLeaveDay[]>("paid_leave_days", { p_month: `${month}-01` }),
  myPaidLeaves: () => rpc<{ date: string; reason: string; halfDay: boolean }[]>("my_paid_leaves"),
  attUploads: () => rpc<{ id: string; kind: string; file: string; by: string | null; at: string; rows: number; added: number; updated: number; kept: number; from: string | null; to: string | null; deletedAt: string | null; deletedBy: string | null }[]>("att_uploads"),
  attDeleteUpload: (id: string) => rpc<{ removed: number; restored: number; kept: number }>("att_delete_upload", { p_upload: id }),
  attDashboard: () => rpc<AttDashboard>("att_dashboard"),
  attMyUpdates: () => rpc<{ month: string; updatedAt: string }[]>("att_my_updates"),
  attMarkChecked: (month: string) => rpc<void>("att_mark_checked", { p_month: `${month}-01` }),
  attChecks: (month: string) => rpc<{ employee: PersonRef; updatedAt: string; checkedAt: string | null }[]>("att_checks", { p_month: `${month}-01` }),

  // Sales daily reports (Normal + Sole Selling)
  listProjects: () => rpc<Project[]>("list_projects"),
  saveProject: (id: string | null, name: string, status: Project["status"] | null) =>
    rpc<Project>("save_project", { p_id: id, p_name: name, p_status: status }),
  getEmployeeProjects: (employeeId: string) => rpc<string[]>("get_employee_projects", { p_employee_id: employeeId }),
  setEmployeeProjects: (employeeId: string, projectIds: string[]) =>
    rpc<void>("set_employee_projects", { p_employee_id: employeeId, p_project_ids: projectIds }),
  reportOptions: () => rpc<ReportOption[]>("report_options"),
  reportForm: (args: { reportId?: string | null; employeeId?: string | null; type?: SalesReportType | null; projectId?: string | null; date?: string | null }) =>
    rpc<ReportFormData>("report_form", {
      p_report_id: args.reportId ?? null, p_employee_id: args.employeeId ?? null, p_type: args.type ?? null,
      p_project: args.projectId ?? null, p_date: args.date ?? null,
    }),
  // With hot client changes, the report and the changes save together (all or nothing).
  saveSalesReport: (args: { reportId?: string | null; employeeId?: string | null; type?: SalesReportType | null; projectId?: string | null; date?: string | null; payload: ReportPayload; hot?: HotClientInput[] }) =>
    rpc<SalesReportDetail>(args.hot?.length ? "save_sales_report_hot" : "save_sales_report", {
      p_report_id: args.reportId ?? null, p_employee_id: args.employeeId ?? null, p_type: args.type ?? null,
      p_project: args.projectId ?? null, p_date: args.date ?? null, p_payload: args.payload,
      ...(args.hot?.length ? { p_hot: args.hot } : {}),
    }),
  /** Daily Reports -> Site visits: "Site visit done" + walk-ins. Own only, or everyone for HR / Admin (report_visits.sql). */
  reportVisits: (from: string, to: string, employeeId: string | null) => rpc<ReportVisit[]>("report_visits_list", { p_from: from, p_to: to, p_employee: employeeId }),
  hotClients: (employeeId: string | null) => rpc<HotClient[]>("hot_clients_list", { p_employee: employeeId }),
  hotClientSave: (data: HotClientInput) => rpc<HotClient>("hot_client_save", { p_data: data }),
  hotClientHistory: (id: string) => rpc<HotChange[]>("hot_client_history", { p_id: id }),
  hotClientProjects: () => rpc<{ id: string; name: string }[]>("hot_client_projects"),
  hotForReport: (reportId: string) => rpc<HotReportBlock>("hot_clients_for_report", { p_report_id: reportId }),
  getReport: (id: string) => rpc<SalesReportDetail>("get_report", { p_report_id: id }),
  reportHistory: (id: string) => rpc<ReportChange[]>("report_history", { p_report_id: id }),
  mySalesReports: (month: string | null) => rpc<SalesReportRow[]>("my_sales_reports", { p_month: month }),
  listSalesReports: (f: { from: string; to: string; type: SalesReportType | null; projectId: string | null; employeeId: string | null }) =>
    rpc<SalesReportRow[]>("list_sales_reports", {
      p_from: f.from, p_to: f.to, p_type: f.type, p_project: f.projectId, p_employee_id: f.employeeId,
    }),
  teamReportSummary: (f: { date: string; type: SalesReportType | null; projectId: string | null; employeeId: string | null }) =>
    rpc<TeamSummaryGroup[]>("team_report_summary", { p_date: f.date, p_type: f.type, p_project: f.projectId, p_employee_id: f.employeeId }),
  getReportEmailRecipients: () => rpc<string[]>("get_report_email_recipients"),
  setReportEmailRecipients: (emails: string[]) => rpc<string[]>("set_report_email_recipients", { p_emails: emails }),
  getReportEmailTime: () => rpc<string>("get_report_email_time"),
  setReportEmailTime: (time: string) => rpc<string>("set_report_email_time", { p_time: time }),
  deleteSalesReport: (id: string) => rpc<void>("delete_sales_report", { p_report_id: id }),
  convertSalesReport: (id: string, projectId: string, giveAccess: boolean) =>
    rpc<SalesReportRow>("convert_sales_report", { p_report_id: id, p_project_id: projectId, p_give_access: giveAccess }),
  listEmployeeAliases: () => rpc<{ alias: string; employeeId: string }[]>("list_employee_aliases"),
  importReports: (data: unknown) => rpc<Record<string, number>>("import_reports", { p_data: data }),

  // Leave (supabase/leave.sql)
  leaveOverview: () => rpc<LeaveOverview>("leave_overview"),
  leaveUploadChunk: (uploadId: string, seq: number, base64: string) =>
    rpc<void>("leave_upload_chunk", { p_upload: uploadId, p_seq: seq, p_data: base64 }),
  leavePreview: (f: { start: string; end: string; half: string | null }) =>
    rpc<LeavePreview>("leave_preview", { p_kind: "Leave", p_start: f.start, p_end: f.end, p_half: f.half, p_comp_off: null }),
  leaveApply: (data: Record<string, unknown>) => rpc<LeaveApplication>("leave_apply", { p_data: data }),
  leaveCancel: (id: string, from: string | null, note: string) =>
    rpc<LeaveApplication>("leave_cancel", { p_id: id, p_from: from, p_note: note }),
  leaveTimeline: (id: string) => rpc<{ at: string; by: string | null; action: string; details: string | null }[]>("leave_timeline", { p_id: id }),
  leaveAttachment: (id: string) => rpc<{ name: string; mime: string; data: string } | null>("leave_attachment", { p_id: id }),
  leaveQueue: (status: "Pending" | "Upcoming" | "All") => rpc<LeaveApplication[]>("leave_queue", { p_status: status }),
  leaveDecide: (id: string, approve: boolean, note: string) =>
    rpc<LeaveApplication>("leave_decide", { p_id: id, p_approve: approve, p_note: note }),
  leaveDashboard: () => rpc<LeaveDashboard>("leave_dashboard"),

  // Notifications (supabase/notifications.sql)
  notifications: () => rpc<NotificationList>("notifications_list"),
  markNotificationRead: (id: number | null) => rpc<void>("notifications_read", { p_id: id }),
  notificationPrefs: () => rpc<{ off: string[] }>("notification_prefs_get"),
  setNotificationPref: (type: string, on: boolean) => rpc<{ off: string[] }>("notification_prefs_set", { p_type: type, p_on: on }),
  notifyTest: () => rpc<void>("notify_test"),
  pushSubscribe: (s: { endpoint: string; p256dh: string; auth: string }) =>
    rpc<void>("push_subscribe", { p_endpoint: s.endpoint, p_p256dh: s.p256dh, p_auth: s.auth, p_user_agent: navigator.userAgent }),
  pushUnsubscribe: (endpoint: string) => rpc<void>("push_unsubscribe", { p_endpoint: endpoint }),
  getReportReminders: () => rpc<boolean>("get_report_reminders"),
  setReportReminders: (on: boolean) => rpc<boolean>("set_report_reminders", { p_on: on }),
  getVisitReminder: () => rpc<{ on: boolean; time: string }>("get_visit_reminder"),
  setVisitReminder: (on: boolean | null, time: string | null) => rpc<{ on: boolean; time: string }>("set_visit_reminder", { p_on: on, p_time: time }),
  getReportReminderTime: () => rpc<string>("get_report_reminder_time"),
  setReportReminderTime: (time: string) => rpc<string>("set_report_reminder_time", { p_time: time }),

  // Dashboards
  employeeDashboard: () => rpc<EmployeeDashboard>("employee_dashboard"),
  adminDashboard: () => rpc<AdminDashboard>("admin_dashboard"),
  saveDashboardLayout: (layout: DashboardItem[] | null, preset: string | null) =>
    rpc<SavedDashboard | null>("save_dashboard_layout", { p_layout: layout, p_preset: preset }),
};

/** The current session token, for calls to the panel's own server routes. */
export function getSessionToken() {
  return sessionToken;
}

export function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong. Please try again.";
}
