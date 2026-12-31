"use client";

import { DraftForm, useDraft } from "@/lib/drafts";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, GitMerge, ListChecks, Pencil, Plus, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton, Toggle } from "@/components/ui/button";
import { CheckBox } from "@/components/ui/checkbox";
import { Modal, inputCls } from "@/components/ui/modal";
import { EmptyState, ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { pickable, refreshListOptions, useListOptions } from "@/lib/lists";
import { Select } from "@/components/ui/pickers";
import { cn } from "@/lib/utils";
import type { ListItem, ListKind } from "@/types";
import { CrmDataCard } from "@/components/crm/crm-data-upload";

const TABS: { value: ListKind; label: string; one: string }[] = [
  { value: "project", label: "Projects", one: "project" },
  { value: "location", label: "Locations", one: "location" },
  { value: "source", label: "Sources", one: "source" },
  { value: "visit_type", label: "Visit types", one: "visit type" },
  { value: "department", label: "Departments", one: "department" },
  { value: "designation", label: "Designations", one: "designation" },
];
const records = (n: number) => `used in ${n} record${n === 1 ? "" : "s"}`;

/** Lists (Admin only): the one place names come from. Builder Data is separate. */
export default function ListsPage() {
  const { user, permissions } = useSession();
  const allowed = user?.role === "Admin" && !!permissions?.lists;
  const [tab, setTab] = useState<ListKind>("project");
  useEffect(() => { const t = new URLSearchParams(window.location.search).get("tab"); if (t && TABS.some((x) => x.value === t)) setTab(t as ListKind); }, []);
  if (!allowed) return <EmptyState icon={ListChecks} title="Lists are for Admin only" />;
  return (
    // pb-20: the last row's switch stays clear of the floating Assist button.
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4 pb-20">
      <PageHeader title="Lists" subtitle="Names picked across the panel. Renames and merges show everywhere at once." />
      <CrmDataCard />
      <Tabs tabs={TABS.map((t) => ({ value: t.value, label: t.label }))} value={tab} onChange={setTab} />
      <ListTab key={tab} kind={tab} one={TABS.find((t) => t.value === tab)!.one} />
    </div>
  );
}

function ListTab({ kind, one }: { kind: ListKind; one: string }) {
  const toast = useToast();
  const page = useApi(() => api.listsGet(kind), [kind]);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [edit, setEdit] = useState<{ id: string | null; name: string } | null>(null);
  // Drafts: the add / rename box keeps what was typed until saved, Clear, or Ctrl+Shift+R.
  const draft = useDraft(edit ? `lists:${kind}:${edit.id ?? "new"}` : null, edit, setEdit as (v: unknown) => void);
  const [merge, setMerge] = useState<{ from: ListItem; into: ListItem } | null>(null);
  const [busy, setBusy] = useState(false);
  const items = useMemo(() => page.data?.items ?? [], [page.data]);
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const shown = items.filter((i) => !q.trim() || norm(i.name).includes(norm(q)));
  const done = () => { page.reload(); refreshListOptions(); };

  const save = async () => {
    if (!edit) return;
    const name = edit.name.trim().replace(/\s+/g, " ");
    const clash = items.find((i) => norm(i.name) === norm(name) && i.id !== edit.id);
    if (clash) return toast(`"${clash.name}" is already in the list.`, "error");
    setBusy(true);
    try { await api.listSave(kind, edit.id, name); toast(edit.id ? "Renamed." : `${name} added.`); draft.clear(); setEdit(null); done(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const setActive = async (i: ListItem, v: boolean) => {
    try { await api.listSetActive(kind, i.id, v); toast(`${i.name} is ${v ? "active" : "inactive"}.`); done(); } catch (e) { toast(errorMessage(e), "error"); }
  };
  // Projects: the usual Location (fills Location on Site Visits).
  const lists = useListOptions();
  const setLocation = async (i: ListItem, loc: string | null) => {
    try { await api.listProjectSetLocation(i.id, loc); toast(loc ? `${i.name}: location set.` : `${i.name}: location cleared.`); done(); } catch (e) { toast(errorMessage(e), "error"); }
  };
  const doMerge = async () => {
    if (!merge) return;
    setBusy(true);
    try { const n = await api.listMerge(kind, merge.from.id, merge.into.id); toast(`Merged: ${n} record${n === 1 ? "" : "s"} moved to ${merge.into.name}.`); setMerge(null); setPicked([]); done(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const pair = picked.map((id) => items.find((i) => i.id === id)).filter((i): i is ListItem => !!i);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${one}s`} aria-label="Search list"
            className="min-h-10 w-full rounded-pill border border-surface-border bg-white py-2 pl-9 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brand sm:text-sm" />
        </label>
        {pair.length === 2 && (
          <SecondaryButton onClick={() => setMerge({ from: pair[0], into: pair[1] })}><GitMerge className="h-4 w-4" />Merge {pair[0].name} into {pair[1].name}</SecondaryButton>
        )}
        <PrimaryButton onClick={() => setEdit({ id: null, name: q.trim() })} className="ml-auto"><Plus className="h-4 w-4" />Add</PrimaryButton>
      </div>
      <p className="text-xs text-ink-faint">Tick two items to merge them. Items are never deleted: switch one off to hide it from the pickers; its records keep it.</p>

      {(page.data?.unlinked.length ?? 0) > 0 && (
        <Card className="border-status-warning/40 bg-status-warningBg p-3">
          <p className="text-sm font-medium text-status-warning">Not in Lists yet (old text on records)</p>
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="Not in Lists">
            {page.data!.unlinked.map((u) => (
              <li key={u.name} className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-sm">
                <span>{u.name} <span className="text-xs text-ink-faint">({u.used})</span></span>
                <button type="button" onClick={() => setEdit({ id: null, name: u.name })} className="text-xs font-medium text-brand" aria-label={`Add ${u.name} to the list`}>Add</button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-muted">Add a name (or the right spelling) and the records link to it.</p>
        </Card>
      )}

      {page.error ? <ErrorBanner message={page.error} onRetry={page.reload} /> : !page.data ? <Skeleton className="h-48" /> : !shown.length ? (
        <EmptyState icon={ListChecks} title={items.length ? "No match" : `No ${one}s yet`} />
      ) : (
        <Card className="divide-y divide-surface-border">
          <ul aria-label={`${one} list`}>
            {shown.map((i) => {
              const on = picked.includes(i.id);
              return (
                <li key={i.id} className={cn("flex items-center gap-3 px-3 py-2.5", !i.active && "bg-surface/60")} data-item={i.name}>
                  <button type="button" role="checkbox" aria-checked={on} aria-label={`Select ${i.name}`}
                    onClick={() => setPicked((p) => (on ? p.filter((x) => x !== i.id) : [...p.slice(-1), i.id]))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-surface">
                    <CheckBox checked={on} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className={cn("break-words text-sm font-medium", i.active ? "text-ink" : "text-ink-faint")}>{i.name}{!i.active && <span className="ml-2 text-xs font-normal">Inactive</span>}</p>
                    <p className="text-xs text-ink-faint">{records(i.used ?? 0)}{i.role ? " · built in" : ""}</p>
                  </div>
                  <button type="button" onClick={() => setEdit({ id: i.id, name: i.name })} aria-label={`Rename ${i.name}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>
                  {kind === "project" && (
                    <Select value={i.locationId ?? ""} onChange={(v) => setLocation(i, v || null)} ariaLabel={`Location for ${i.name}`} placeholder="No location"
                      className="w-32 sm:w-44" options={[{ value: "", label: "No location" }, ...pickable(lists, "location", [i.locationId]).map((l) => ({ value: l.id, label: l.name }))]} />
                  )}
                  <Toggle checked={i.active} onChange={(v) => setActive(i, v)} label={`${i.name} active`} />
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Rename ${one}` : `Add ${one}`} size="sm"
        footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setEdit(null)}>Cancel</SecondaryButton><PrimaryButton onClick={save} disabled={busy || !edit?.name.trim()}>{busy ? "Saving…" : "Save"}</PrimaryButton></div>}>
        <DraftForm draft={draft}><form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input autoFocus value={edit?.name ?? ""} onChange={(e) => setEdit((x) => x && { ...x, name: e.target.value })} aria-label="Name" className={inputCls} />
          {edit?.id && <p className="mt-2 text-xs text-ink-faint">The new name shows everywhere this {one} is used.</p>}
        </form></DraftForm>
      </Modal>
      <Modal open={!!merge} onClose={() => setMerge(null)} title="Merge?" size="sm"
        footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setMerge(null)}>Cancel</SecondaryButton><PrimaryButton onClick={doMerge} disabled={busy}>{busy ? "Merging…" : "Merge"}</PrimaryButton></div>}>
        {merge && (
          <div className="space-y-3 text-sm text-ink-muted">
            <p><span className="font-semibold text-ink">{merge.from.name}</span> into <span className="font-semibold text-ink">{merge.into.name}</span></p>
            <p>{merge.from.used ?? 0} record{merge.from.used === 1 ? "" : "s"} move to {merge.into.name}, then {merge.from.name} is removed. This can&apos;t be undone.</p>
            <button type="button" onClick={() => setMerge({ from: merge.into, into: merge.from })} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand"><ArrowLeftRight className="h-4 w-4" />Swap direction</button>
          </div>
        )}
      </Modal>
    </div>
  );
}
