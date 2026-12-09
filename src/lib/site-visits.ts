import { SV_SOURCES, SV_TYPES, type SvGroup } from "@/types";

/** Site Visits register helpers (cleaning typed / uploaded values). Separate from Daily Reports. */

/** "+91 98765 43210" → "9876543210"; null if it isn't a 10-digit number. */
export function cleanMobile(v: unknown): string | null {
  let d = String(v ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^\d{10}$/.test(d) ? d : null;
}

const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

/** dd-mm-yyyy, dd/mm/yyyy, dd/mm/yy, dd.mm.yyyy, yyyy-mm-dd, Excel dates / serial numbers → "yyyy-mm-dd" (or null). */
export function parseDate(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date && !isNaN(v.getTime())) return iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400e3));
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return iso(y, +m[2], +m[1]); }
  return null;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const SOURCE_ALIASES: Record<string, (typeof SV_SOURCES)[number] | ""> = {
  walkin: "Walk In", walking: "Walk In", direct: "Walk In",
  facebook: "Facebook/Digital Marketing", fb: "Facebook/Digital Marketing", digital: "Facebook/Digital Marketing", digitalmarketing: "Facebook/Digital Marketing",
  facebookdigitalmarketing: "Facebook/Digital Marketing", instagram: "Facebook/Digital Marketing", meta: "Facebook/Digital Marketing", google: "Facebook/Digital Marketing",
  housing: "Housing", housingcom: "Housing",
  "99acres": "99 Acres", "99acre": "99 Acres", ninetynineacres: "99 Acres",
  magicbricks: "Magicbricks", magicbrick: "Magicbricks", mb: "Magicbricks",
  paiddata: "Paid Data", data: "Paid Data",
  channelpartner: "Channel Partner", cp: "Channel Partner", broker: "Channel Partner",
  reference: "Reference", refrence: "Reference", referance: "Reference", referral: "Reference", ref: "Reference",
  callreceived: "Call Received", call: "Call Received", inbound: "Call Received", incomingcall: "Call Received",
  otherpaid: "Other Paid",
  tbd: "", na: "", none: "", "": "",
};

/** Source as typed / uploaded → one of the list ("" = blank). undefined = not recognised. */
export function normaliseSource(v: unknown): string | undefined {
  const k = key(String(v ?? ""));
  if (k in SOURCE_ALIASES) return SOURCE_ALIASES[k];
  return SV_SOURCES.find((s) => key(s) === k);
}

const TYPE_ALIASES: Record<string, (typeof SV_TYPES)[number]> = {
  firstvisit: "First visit", first: "First visit", fv: "First visit", new: "First visit", fresh: "First visit",
  revisit: "Revisit", rv: "Revisit", second: "Revisit", secondvisit: "Revisit",
  closuremeeting: "Closure meeting", closure: "Closure meeting", meeting: "Closure meeting",
  booking: "Booking", booked: "Booking", rent: "Rent", rental: "Rent",
};
export function normaliseType(v: unknown): string | undefined {
  const k = key(String(v ?? ""));
  if (!k) return "";
  return TYPE_ALIASES[k] ?? SV_TYPES.find((t) => key(t) === k);
}

/** A typed name → the group member (full or first name, any case), else null. */
export function matchMember(g: SvGroup, name: unknown) {
  const n = String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!n) return null;
  return g.members.find((m) => m.name.toLowerCase() === n)
    ?? (g.members.filter((m) => m.name.toLowerCase().split(" ")[0] === n.split(" ")[0]).length === 1
      ? g.members.find((m) => m.name.toLowerCase().split(" ")[0] === n.split(" ")[0]) : null)
    ?? null;
}

/** "9876543210" → "98765 43210" for showing (masked numbers stay as they are). */
export const showMobile = (m: string) => (/^\d{10}$/.test(m) ? `${m.slice(0, 5)} ${m.slice(5)}` : m);

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-09-09" -> "9 Sep 2026" (same everywhere; the browser's own format may say "Sept"). */
export const dayLabel = (d: string) => { const [y, m, day] = d.slice(0, 10).split("-").map(Number); return `${day} ${MON[m - 1]} ${y}`; };

/** Same date + same mobile + a project in common (or both without projects). */
export function sameVisit(a: { date: string; projects: string[] }, b: { date: string; projects: string[] }) {
  if (a.date !== b.date) return false;
  if (!a.projects.length && !b.projects.length) return true;
  const set = new Set(a.projects.map((p) => p.toLowerCase()));
  return b.projects.some((p) => set.has(p.toLowerCase()));
}

/** Earliest visit date a non-Admin may use: today minus 3 months (31 May -> 28/29 Feb). Same rule as
 *  private.sv_min_date() in supabase/sv_backdate.sql. Admin has no limit. */
export function svMinDate(today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 - 3, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}
