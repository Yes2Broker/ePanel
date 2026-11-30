"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Save } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cleanMobile } from "@/lib/site-visits";
import { todayISO } from "@/lib/utils";
import { blankDraft, rowNotes, rowProblem, toInput, VisitFields, type Draft } from "@/components/site-visits/fields";
import type { SvLookup, SvMeta } from "@/types";

export const projectOptions = (meta: SvMeta, groupId: string | null) => {
  const g = meta.groups.find((x) => x.id === groupId);
  const seen = new Set<string>();
  return [...(g?.projects.map((p) => p.name) ?? []), ...meta.builderProjects].filter((p) => { const k = p.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
};

/** Leader (or HR/Admin): many rows at once, then Save all. */
export function AddVisits({ meta, onSaved }: { meta: SvMeta; onSaved: () => void }) {
  const toast = useToast();
  const today = todayISO();
  const monthStart = `${today.slice(0, 7)}-01`;
  const [groupId, setGroupId] = useState<string>(meta.leaderOf ?? (meta.manager ? meta.groups[0]?.id ?? "" : ""));
  const group = meta.groups.find((g) => g.id === groupId);
  const [rows, setRows] = useState<Draft[]>(() => [blankDraft(today)]);
  const [lookup, setLookup] = useState<SvLookup>({});
  const asked = useRef(new Set<string>());
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const projects = useMemo(() => projectOptions(meta, groupId), [meta, groupId]);

  // Look up each new 10-digit number once; a first-time row then becomes "Revisit" (unless the type was changed by hand).
  const mobiles = rows.map((r) => cleanMobile(r.mobile)).filter((m): m is string => !!m);
  const want = mobiles.filter((m) => !asked.current.has(m));
  useEffect(() => {
    if (!want.length) return;
    want.forEach((m) => asked.current.add(m));
    api.svLookup(want).then((res) => setLookup((l) => ({ ...l, ...res }))).catch(() => want.forEach((m) => asked.current.delete(m)));
  }, [want.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setRows((rs) => rs.some((r) => !r.typeTouched && r.type === "First visit" && lookup[cleanMobile(r.mobile) ?? ""])
      ? rs.map((r) => (!r.typeTouched && r.type === "First visit" && lookup[cleanMobile(r.mobile) ?? ""] ? { ...r, type: "Revisit" } : r)) : rs);
  }, [lookup, mobiles.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (key: string, p: Partial<Draft>) => setRows((rs) => rs.map((r) => {
    if (r.key !== key) return r;
    const n = { ...r, ...p };
    // A changed number starts again from "First visit" unless the type was picked by hand.
    if (p.mobile !== undefined && !n.typeTouched && cleanMobile(p.mobile) !== cleanMobile(r.mobile)) n.type = lookup[cleanMobile(p.mobile) ?? ""] ? "Revisit" : "First visit";
    return n;
  }));
  const addRow = () => setRows((rs) => [...rs, { ...blankDraft(rs[rs.length - 1]?.date || today), doneById: rs[rs.length - 1]?.doneById ?? null }]);

  const saveAll = async () => {
    setTried(true);
    if (!group) return toast("Choose a group.", "error");
    const bad = rows.map((r, i) => [i + 1, rowProblem(r, monthStart)] as const).find(([, p]) => p);
    if (bad) return toast(`Row ${bad[0]}: ${bad[1]}.`, "error");
    setSaving(true);
    try {
      const n = await api.svSave(group.id, rows.map(toInput), false);
      toast(`${n} visit${n === 1 ? "" : "s"} saved.`);
      setRows([blankDraft(today)]); setTried(false); setLookup({}); asked.current.clear();
      onSaved();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };

  if (!group && !meta.manager) return null;
  return (
    <div className="space-y-3">
      {meta.manager && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-muted">Group</span>
          <Select value={groupId} onChange={(v) => { setGroupId(v); setRows((rs) => rs.map((r) => ({ ...r, doneById: null, other: false }))); }} ariaLabel="Group" options={meta.groups.map((g) => ({ value: g.id, label: g.name }))} />
        </div>
      )}
      {!group ? <p className="text-sm text-ink-faint">Make a group first (Groups tab).</p> : (
        <>
          {rows.map((r, i) => {
            const p = tried ? rowProblem(r, monthStart) : null;
            return (
              <Card key={r.key} className={p ? "p-4 ring-1 ring-status-danger" : "p-4"}>
                <VisitFields d={r} index={i + 1} group={group} localities={meta.localities} projects={projects} minDate={monthStart}
                  notes={rowNotes(r, lookup, rows)} onChange={(x) => patch(r.key, x)}
                  onRemove={rows.length > 1 ? () => setRows((rs) => rs.filter((x) => x.key !== r.key)) : undefined} />
                {p && <p className="mt-2 text-xs font-medium text-status-danger">Row {i + 1}: {p}.</p>}
              </Card>
            );
          })}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SecondaryButton onClick={addRow}><Plus className="h-4 w-4" />Add row</SecondaryButton>
            <PrimaryButton onClick={saveAll} disabled={saving}><Save className="h-4 w-4" />{saving ? "Saving…" : `Save all (${rows.length})`}</PrimaryButton>
          </div>
        </>
      )}
    </div>
  );
}
