"use client";

import { DraftForm, useDraftFields } from "@/lib/drafts";
import { useState } from "react";
import { Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton, Toggle } from "@/components/ui/button";
import { CheckRow } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/pickers";
import { Field, Modal, inputCls } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { NOT_IN_LIST_NOTE, pickable, useListOptions } from "@/lib/lists";
import type { SvGroup, SvMeta } from "@/types";

/** Admin: groups (name, leader, members, projects). */
export function Groups({ meta, onChanged }: { meta: SvMeta; onChanged: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState<SvGroup | "new" | null>(null);
  const [deleting, setDeleting] = useState<SvGroup | null>(null);
  const del = async () => {
    if (!deleting) return;
    try { await api.svGroupDelete(deleting.id); toast(`${deleting.name} deleted.`); setDeleting(null); onChanged(); } catch (e) { toast(errorMessage(e), "error"); }
  };
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><PrimaryButton onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Add group</PrimaryButton></div>
      {!meta.groups.length ? <EmptyState icon={Users} title="No groups yet" /> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {meta.groups.map((g) => (
            <Card key={g.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="break-words font-semibold text-ink">{g.name}</h3>
                  <p className="text-sm text-ink-muted">Leader: {g.leaderName}</p>
                </div>
                <span className="flex shrink-0">
                  <button type="button" onClick={() => setEditing(g)} aria-label={`Edit ${g.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>
                  <button type="button" onClick={() => setDeleting(g)} aria-label={`Delete ${g.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>
                </span>
              </div>
              <p className="mt-2 break-words text-sm text-ink-muted"><span className="text-ink-faint">Members: </span>{g.members.map((m) => m.name).join(", ")}</p>
              {(g.allProjects || g.projects.length > 0) && <p className="mt-1 break-words text-sm text-ink-muted"><span className="text-ink-faint">Projects: </span>{g.allProjects ? "All projects" : g.projects.map((p) => p.name).join(", ")}</p>}
              {g.kmEnabled && <p className="mt-1 text-xs font-medium text-brand">Kilometre input on</p>}
            </Card>
          ))}
        </div>
      )}
      {editing && <GroupEditor meta={meta} group={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title={`Delete ${deleting?.name ?? ""}?`} size="sm"
        footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setDeleting(null)}>Cancel</SecondaryButton><PrimaryButton onClick={del} className="bg-status-danger hover:bg-status-danger/90">Delete</PrimaryButton></div>}>
        <p className="text-sm text-ink-muted">Its members leave the group. Visits already saved stay in the register under this group name.</p>
      </Modal>
    </div>
  );
}

function GroupEditor({ meta, group, onClose, onSaved }: { meta: SvMeta; group: SvGroup | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? "");
  const [leaderId, setLeaderId] = useState(group?.leaderId ?? "");
  const [members, setMembers] = useState<string[]>(group?.members.map((m) => m.id) ?? []);
  const lists = useListOptions();
  const [allProjects, setAllProjects] = useState(!!group?.allProjects);
  const [kmEnabled, setKmEnabled] = useState(!!group?.kmEnabled);
  const [projects, setProjects] = useState<string[]>(group?.projects.map((p) => p.id).filter((x): x is string => !!x) ?? []);
  const [q, setQ] = useState("");
  const [pq, setPq] = useState("");
  const activeProjects = pickable(lists, "project", allProjects ? [] : projects);
  const shownProjects = activeProjects.filter((p) => !pq.trim() || p.name.toLowerCase().includes(pq.trim().toLowerCase()));
  // "Select all" = every active project, now and later. Unticking one turns it off and keeps the rest ticked.
  const ticked = (id: string) => allProjects || projects.includes(id);
  const tick = (id: string, v: boolean) => {
    if (allProjects) { setAllProjects(false); setProjects(activeProjects.map((p) => p.id).filter((x) => x !== id)); return; }
    setProjects((ps) => (v ? [...ps, id] : ps.filter((x) => x !== id)));
  };
  const [saving, setSaving] = useState(false);
  // Drafts: kept until saved, Clear, or Ctrl+Shift+R.
  const draft = useDraftFields(`sv-group:${group?.id ?? "new"}`, { name: [name, setName], leaderId: [leaderId, setLeaderId], members: [members, setMembers], allProjects: [allProjects, setAllProjects], kmEnabled: [kmEnabled, setKmEnabled], projects: [projects, setProjects] });
  const groupName = (id: string | null) => meta.groups.find((g) => g.id === id)?.name;
  // Many groups per person: just a note.
  const elsewhere = (e: { groupIds?: string[] }) => (e.groupIds ?? []).filter((g) => g !== group?.id).map(groupName).filter(Boolean).join(", ") || undefined;
  const people = meta.employees.filter((e) => !q.trim() || e.name.toLowerCase().includes(q.trim().toLowerCase()));
  const save = async () => {
    setSaving(true);
    try {
      await api.svGroupSave({
        id: group?.id, name: name.trim(), leaderId, memberIds: Array.from(new Set([leaderId, ...members].filter(Boolean))), allProjects, kmEnabled,
        projects: allProjects ? [] : projects.map((id) => ({ id, name: lists?.project.find((p) => p.id === id)?.name ?? "" })),
      });
      draft.clear(); toast(group ? "Group saved." : "Group added."); onSaved();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title={group ? `Edit ${group.name}` : "Add group"} size="lg"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton><PrimaryButton onClick={save} disabled={saving || !name.trim() || !leaderId}>{saving ? "Saving…" : "Save"}</PrimaryButton></div>}>
      <DraftForm draft={draft} className="space-y-4">
        <Field label="Group name"><input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} aria-label="Group name" /></Field>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-ink-muted">Leader</span>
          <Select variant="field" className="w-full" value={leaderId} onChange={setLeaderId} ariaLabel="Leader" placeholder="Choose the leader"
            options={meta.employees.map((e) => ({ value: e.id, label: e.name, hint: elsewhere(e) ? `Also in ${elsewhere(e)}` : undefined }))} />
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-ink-muted">Members ({Array.from(new Set([leaderId, ...members].filter(Boolean))).length}, leader included)</span>
          <label className="relative mb-2 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" className={`${inputCls} pl-9`} />
          </label>
          <div className="max-h-64 space-y-1.5 overflow-y-auto" role="group" aria-label="Members">
            {people.map((e) => {
              const other = elsewhere(e);
              const isLeader = e.id === leaderId;
              return <CheckRow key={e.id} checked={isLeader || members.includes(e.id)} disabled={isLeader} label={e.name}
                note={isLeader ? "Leader" : other ? `Also in ${other}` : undefined}
                onChange={(v) => setMembers((m) => (v ? [...m, e.id] : m.filter((x) => x !== e.id)))} />;
            })}
          </div>
        </div>
        {/* Travel allowance: visits in this group need Kilometres. */}
        <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-surface-border px-3 py-2">
          <span className="text-sm text-ink">Kilometre input<span className="block text-xs text-ink-faint">Each visit needs the kilometres travelled (travel allowance).</span></span>
          <Toggle checked={kmEnabled} onChange={setKmEnabled} label="Kilometre input" />
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-ink-muted">Projects ({allProjects ? "all" : projects.length})</span>
          <label className="relative mb-2 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input value={pq} onChange={(e) => setPq(e.target.value)} placeholder="Search projects" aria-label="Search projects" className={`${inputCls} pl-9`} />
          </label>
          <CheckRow checked={allProjects} label="Select all" note="includes projects added later"
            onChange={(v) => { setAllProjects(v); if (!v) setProjects([]); }} className="mb-1.5" />
          <div className="max-h-64 space-y-1.5 overflow-y-auto" role="group" aria-label="Group projects">
            {shownProjects.map((p) => <CheckRow key={p.id} checked={ticked(p.id)} label={p.name} onChange={(v) => tick(p.id, v)} />)}
            {!shownProjects.length && <p className="px-3 py-2 text-sm text-ink-faint">No match.</p>}
          </div>
          <span className="mt-1 block text-xs text-ink-faint">{NOT_IN_LIST_NOTE}</span>
        </div>
      </DraftForm>
    </Modal>
  );
}
