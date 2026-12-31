/// <reference lib="webworker" />
// Reads the CRM "Lead Tracking Report" (.xlsx or .csv) once, off the main thread, for both pages:
//   * Performance: leads per (Owner Name, Status Name).
//   * Cost Per Lead: leads per (Source Name, Project Name, Created Date).
// Only those five columns are read; nothing else (no name, phone or email) ever leaves this worker.
import { read, utils, SSF, type WorkSheet, type CellObject } from "xlsx";

const norm = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
const SOURCE = ["source name", "source", "lead source", "lead source name"];
const PROJECT = ["project name", "project", "interested project", "project interested", "property name"];
const DATE = ["created date", "lead created date", "created on", "created at", "creation date", "lead date", "enquiry date"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => (y > 1990 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : "");

/** A date cell as yyyy-mm-dd ("" when it can't be read). Text dates are day first (India). */
function toDate(c: CellObject | undefined): string {
  if (!c) return "";
  if (c.t === "n" && typeof c.v === "number") { const p = SSF.parse_date_code(c.v); return p ? iso(p.y, p.m, p.d) : ""; }
  const s = norm(c.w ?? c.v).toLowerCase();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[-/ ]([a-z]{3})[a-z]*[-/ ,]+(\d{4})/);
  if (m && MONTHS.includes(m[2])) return iso(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1]);
  return "";
}

const OWNER = ["owner name"];
const STATUS = ["status name"];

export type CrmDataOut = {
  ok: boolean; error?: string;
  perf?: { rows: { owner: string; status: string; count: number }[]; total: number } | null;
  cpl?: { rows: { source: string; project: string; date: string; count: number }[]; total: number; dated: boolean; hasProject: boolean } | null;
};

self.onmessage = (ev: MessageEvent<{ name: string; buf: ArrayBuffer }>) => {
  try {
    const { name, buf } = ev.data;
    const csv = /\.csv$/i.test(name);
    const wb = csv
      ? read(new TextDecoder("utf-8").decode(buf).replace(/^\uFEFF/, ""), { type: "string", raw: true, cellDates: false })
      : read(buf, { type: "array", cellDates: false, cellFormula: false, cellHTML: false, cellStyles: false });
    const ws: WorkSheet = wb.Sheets[wb.SheetNames[0]];
    if (!ws || !ws["!ref"]) throw new Error("The file is empty.");
    const range = utils.decode_range(ws["!ref"]);
    const at = (r: number, c: number) => ws[utils.encode_cell({ r, c })] as CellObject | undefined;
    const text = (r: number, c: number) => (c >= 0 ? norm(at(r, c)?.w ?? at(r, c)?.v) : "");
    // The header row is somewhere in the first rows (a report may have a title above it).
    let head = -1, oc = -1, stc = -1, sc = -1, pc = -1, dc = -1;
    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 30) && head < 0; r++) {
      const hs: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) hs[c] = text(r, c).toLowerCase();
      const find = (names: string[]) => { for (const n of names) { const i = hs.indexOf(n); if (i >= 0) return i; } return -1; };
      const o = find(OWNER), st = find(STATUS), s = find(SOURCE);
      if ((o >= 0 && st >= 0) || s >= 0) { head = r; oc = o; stc = st; sc = s; pc = find(PROJECT); dc = find(DATE); }
    }
    if (head < 0) throw new Error("Couldn't find the \"Owner Name\" / \"Status Name\" or \"Source Name\" columns. Upload the CRM Lead Tracking Report.");
    const perfOn = oc >= 0 && stc >= 0, cplOn = sc >= 0;
    const perf = new Map<string, number>();
    const cpl = new Map<string, { source: string; project: string; date: string; count: number }>();
    let perfTotal = 0, cplTotal = 0;
    for (let r = head + 1; r <= range.e.r; r++) {
      if (perfOn) {
        const owner = text(r, oc), status = text(r, stc);
        if (owner || status) {
          perfTotal++;
          const k = owner.toLowerCase() + "\u0000" + status.toLowerCase();
          perf.set(k, (perf.get(k) ?? 0) + 1);
        }
      }
      if (cplOn) {
        // Counted case-insensitively; the first spelling seen is kept (it shows in the Name dropdown).
        const source = text(r, sc);
        if (source) {
          const project = text(r, pc), date = dc >= 0 ? toDate(at(r, dc)) : "";
          cplTotal++;
          const k = [source.toLowerCase(), project.toLowerCase(), date].join("\u0000");
          const row = cpl.get(k);
          if (row) row.count++; else cpl.set(k, { source, project, date, count: 1 });
        }
      }
    }
    const out: CrmDataOut = {
      ok: true,
      perf: perfOn ? { rows: Array.from(perf, ([k, count]) => { const [owner, status] = k.split("\u0000"); return { owner, status, count }; }), total: perfTotal } : null,
      cpl: cplOn ? { rows: Array.from(cpl.values()), total: cplTotal, dated: dc >= 0, hasProject: pc >= 0 } : null,
    };
    self.postMessage(out);
  } catch (e) {
    self.postMessage({ ok: false, error: e instanceof Error ? e.message : "Couldn't read the file." });
  }
};
