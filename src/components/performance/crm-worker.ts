/// <reference lib="webworker" />
// Reads a LeadPluss "Lead Tracking Report" (.xlsx or .csv) off the main thread and counts leads per
// (Owner Name, Status Name). Only those two columns are read; nothing else (no phone, no customer)
// ever leaves this worker.
import { read, utils, type WorkSheet } from "xlsx";

const norm = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
const cell = (ws: WorkSheet, r: number, c: number) => {
  const x = ws[utils.encode_cell({ r, c })];
  return x ? (x.w ?? x.v) : "";
};

self.onmessage = (ev: MessageEvent<{ name: string; buf: ArrayBuffer }>) => {
  try {
    const { name, buf } = ev.data;
    const csv = /\.csv$/i.test(name);
    const wb = csv
      ? read(new TextDecoder("utf-8").decode(buf).replace(/^﻿/, ""), { type: "string", raw: true, cellDates: false })
      : read(buf, { type: "array", cellDates: false, cellFormula: false, cellHTML: false, cellStyles: false });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws || !ws["!ref"]) throw new Error("The file is empty.");
    const range = utils.decode_range(ws["!ref"]);
    // The header row is somewhere in the first rows (the report has a title above it).
    let head = -1, oc = -1, sc = -1;
    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 30) && head < 0; r++) {
      let o = -1, s = -1;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const h = norm(cell(ws, r, c)).toLowerCase();
        if (h === "owner name") o = c; else if (h === "status name") s = c;
      }
      if (o >= 0 && s >= 0) { head = r; oc = o; sc = s; }
    }
    if (head < 0) throw new Error("Couldn't find the \"Owner Name\" and \"Status Name\" columns. Upload the Lead Tracking Report.");
    const counts = new Map<string, number>();
    let total = 0;
    for (let r = head + 1; r <= range.e.r; r++) {
      const owner = norm(cell(ws, r, oc)), status = norm(cell(ws, r, sc));
      if (!owner && !status) continue;
      total++;
      const k = owner.toLowerCase() + "\u0000" + status.toLowerCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const rows = Array.from(counts, ([k, count]) => { const [owner, status] = k.split("\u0000"); return { owner, status, count }; });
    self.postMessage({ ok: true, rows, total });
  } catch (e) {
    self.postMessage({ ok: false, error: e instanceof Error ? e.message : "Couldn't read the file." });
  }
};
