import { ImageResponse } from "next/og";
import { NOTO_400, NOTO_700 } from "@/lib/fonts/noto-sans";
import { PERF_BOLD, PERF_COLS, perfCells, perfTotal } from "@/lib/perf-table";

/**
 * Server-side report images for WhatsApp (satori via next/og: flex layout, no tables).
 *   dailyImage:     the Normal report's DAILY team table, same columns and colours as the 10 PM email.
 *   fortnightImage: the Performance landscape image (same columns, ranks, note and footer as the page's share image).
 */
const ACCENT = "#273992";
const INK = "#1a202c";
const MUTED = "#718096";
const LINE = "#e2e8f0";

interface Totals { leads: number; calls: number; positive: number; scheduled: number; done: number; tokens: number; walkIn?: number }
export interface DailyGroup { title: string; rows: { name: string; off?: string | null; filed?: boolean; daily: Totals }[]; totals: { daily: Totals } }
export interface FortnightRow {
  id: string; name: string; rank: number; move: number | null; newLeads: number; totalLeads: number | null; activeLeads: number | null; hotClients: number;
  calls: number; siteVisits: number; walkIn: number; totalVisits: number; revisits: number; converted: number; visitRate: string; revisitRate: string; closureRate: string;
}
export interface FortnightData { period: { label: string }; rows: FortnightRow[]; note: string; crm: { asOf: string; total: number } | null }

const dateLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const shortName = (full: string) => {
  const p = full.trim().split(/\s+/);
  return p.length === 1 ? p[0] : `${p[0]} ${p[p.length - 1].charAt(0).toUpperCase()}.`;
};

const font = (b64: string) => { const b = Buffer.from(b64, "base64"); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const FONTS = [
  { name: "Noto Sans", data: font(NOTO_400), weight: 400 as const, style: "normal" as const },
  { name: "Noto Sans", data: font(NOTO_700), weight: 700 as const, style: "normal" as const },
];

async function png(el: React.ReactElement, width: number, height: number) {
  const res = new ImageResponse(el, { width, height, fonts: FONTS });
  return Buffer.from(await res.arrayBuffer());
}

function Header({ title, sub }: { title: string; sub: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", background: ACCENT, color: "#fff", padding: "24px 32px" }}>
      <div style={{ display: "flex", fontSize: 34, fontWeight: 700 }}>{title}</div>
      <div style={{ display: "flex", fontSize: 22, color: "#bfdbfe", marginTop: 4 }}>{sub}</div>
    </div>
  );
}

export async function dailyImage(g: DailyGroup | null, date: string) {
  const cols = ["FL", "CM", "P", "SVS", "SVD", "B"];
  const cells = (t: Totals) => [t.leads, t.calls, t.positive, t.scheduled, t.done, t.tokens];
  const rows = g?.rows ?? [];
  const W = 1080, rowH = 56, nameW = 330, colW = (W - 64 - nameW) / cols.length;
  const H = 120 + 60 + rowH * Math.max(rows.length, 1) + 64 + 64;
  const row = (name: string, vals: (string | number)[] | string, bold = false, bg = "#fff") => (
    <div key={name} style={{ display: "flex", height: rowH, alignItems: "center", borderBottom: `1px solid ${LINE}`, background: bg, fontSize: 24, color: INK }}>
      <div style={{ display: "flex", width: nameW, paddingLeft: 16, fontWeight: 700 }}>{name}</div>
      {typeof vals === "string"
        ? <div style={{ display: "flex", flex: 1, justifyContent: "center", color: MUTED, fontStyle: "italic" }}>{vals}</div>
        : vals.map((v, i) => <div key={i} style={{ display: "flex", width: colW, justifyContent: "center", fontWeight: bold ? 700 : 400 }}>{String(v)}</div>)}
    </div>
  );
  return png(
    <div style={{ display: "flex", flexDirection: "column", width: W, height: H, background: "#fff", fontFamily: "Noto Sans" }}>
      <Header title="Daily Sales Performance Report" sub={dateLabel(date)} />
      <div style={{ display: "flex", flexDirection: "column", padding: "0 32px", marginTop: 0 }}>
        <div style={{ display: "flex", height: 60, alignItems: "center", background: ACCENT, color: "#fff", fontSize: 20, fontWeight: 700, marginTop: 16 }}>
          <div style={{ display: "flex", width: nameW, paddingLeft: 16 }}>NAME</div>
          {cols.map((c) => <div key={c} style={{ display: "flex", width: colW, justifyContent: "center" }}>{c}</div>)}
        </div>
        {rows.length ? rows.map((r) => row(shortName(r.name), r.off && !r.filed ? r.off : cells(r.daily))) : row("No reports", "-")}
        {g && row("TEAM TOTAL", cells(g.totals.daily), true, "#f8f9ff")}
      </div>
      <div style={{ display: "flex", justifyContent: "center", marginTop: 16, fontSize: 18, color: MUTED }}>
        FL Fresh Leads · CM Calls Made · P Positive · SVS Visit Scheduled · SVD Visit Done · B Bookings
      </div>
    </div>, W, H);
}

const HEADS = PERF_COLS;
const BOLD = PERF_BOLD;

export async function fortnightImage(r: FortnightData) {
  const W = 1600, rowH = 56, rankW = 80, nameW = 230, colW = (W - 64 - rankW - nameW) / HEADS.length;
  const note = r.note.trim();
  const H = 120 + (note ? 110 : 0) + 84 + rowH * (Math.max(r.rows.length, 1) + 1) + 90;
  const when = r.crm && new Date(r.crm.asOf).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  return png(
    <div style={{ display: "flex", flexDirection: "column", width: W, height: H, background: "#fff", fontFamily: "Noto Sans", color: INK }}>
      <Header title="Yes2Broker · Fortnight Performance" sub={r.period.label} />
      {note && <div style={{ display: "flex", margin: "20px 32px 0", padding: "16px 20px", background: "#eef0fa", borderRadius: 14, fontSize: 24 }}>{note}</div>}
      <div style={{ display: "flex", flexDirection: "column", margin: "20px 32px 0", border: `1px solid ${LINE}`, borderRadius: 14, overflow: "hidden" }}>
        <div style={{ display: "flex", height: 84, alignItems: "flex-end", background: INK, color: "#fff", fontSize: 17, paddingBottom: 12 }}>
          <div style={{ display: "flex", width: rankW, paddingLeft: 14 }}>#</div>
          <div style={{ display: "flex", width: nameW }}>Name</div>
          {HEADS.map(([a, b], i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", width: colW, paddingRight: 10, fontWeight: i === BOLD ? 700 : 400 }}>
              <span>{a}</span>{b ? <span>{b}</span> : null}
            </div>))}
        </div>
        {r.rows.map((x) => {
          const vals = perfCells(x);
          const mv = x.move == null || x.move === 0 ? "" : x.move > 0 ? `\u2191${x.move}` : `\u2193${-x.move}`;
          return (
            <div key={x.id} style={{ display: "flex", height: rowH, alignItems: "center", borderTop: `1px solid ${LINE}`, fontSize: 22 }}>
              <div style={{ display: "flex", width: rankW, paddingLeft: 14, fontWeight: 700 }}>
                {String(x.rank)}{mv ? <span style={{ marginLeft: 6, fontSize: 16, color: (x.move ?? 0) > 0 ? "#059669" : "#dc2626" }}>{mv}</span> : null}
              </div>
              <div style={{ display: "flex", width: nameW, fontWeight: 400 }}>{x.name}</div>
              {vals.map((v, i) => <div key={i} style={{ display: "flex", justifyContent: "flex-end", width: colW, paddingRight: 10, fontWeight: i === BOLD ? 700 : 400 }}>{String(v)}</div>)}
            </div>
          );
        })}
        {r.rows.length > 0 && (
          <div style={{ display: "flex", height: rowH, alignItems: "center", borderTop: `2px solid ${LINE}`, background: "#f3f4f6", fontSize: 22, fontWeight: 700 }}>
            <div style={{ display: "flex", width: rankW }} />
            <div style={{ display: "flex", width: nameW }}>Total</div>
            {perfCells(perfTotal(r.rows)).map((v, i) => <div key={i} style={{ display: "flex", justifyContent: "flex-end", width: colW, paddingRight: 10 }}>{String(v)}</div>)}
          </div>
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "center", marginTop: 22, fontSize: 18, color: MUTED }}>
        {`Yes2Broker · Rank: Converted, Site Visits, Revisits, Hot Clients, Calls, Active Leads, Name${r.crm ? ` · CRM data as of ${when} · ${r.crm.total.toLocaleString("en-IN")} leads` : ""}`}
      </div>
    </div>, W, H);
}
