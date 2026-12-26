"use client";
// The add / edit forms keep drafts (cpl-parts.tsx); the alias pickers here save on pick.

import { useState } from "react";
import { AlertTriangle, IndianRupee, Pencil, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorBanner, PageHeader, Skeleton, Tabs, tableHeadCls } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { formatDate } from "@/lib/utils";
import { crmWhen } from "@/components/performance/crm-panel";
import { CplUploadButton, ProjectForm, SubscriptionForm, rupees } from "@/components/cpl/cpl-parts";
import type { CplProject, CplSubscription } from "@/types";

type Tab = "platforms" | "subscriptions" | "projects";
const STATUS_CLS: Record<string, string> = {
  Active: "bg-status-successBg text-status-success", Upcoming: "bg-brand/15 text-ink", Expired: "bg-surface text-ink-faint", Ended: "bg-surface text-ink-faint",
};
const Status = ({ s }: { s: string }) => <span className={`rounded-pill px-2 py-0.5 text-xs font-medium ${STATUS_CLS[s] ?? ""}`}>{s}</span>;
const td = "whitespace-nowrap px-3 py-2.5";
const num = `${td} text-right tabular-nums`;
const IconBtn = ({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} aria-label={label} className={`flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface ${danger ? "hover:text-status-danger" : "hover:text-ink"}`}>{children}</button>
);

/** Cost Per Lead: platform subscriptions, the projects listed on them, and leads from the CRM master data. */
export default function CostPerLeadPage() {
  const { permissions } = useSession();
  const allowed = !!permissions?.cpl;
  const toast = useToast();
  const q = useApi(() => (allowed ? api.cplGet() : Promise.resolve(null)), [allowed]);
  const [tab, setTab] = useState<Tab>("platforms");
  const [editSub, setEditSub] = useState<CplSubscription | "new" | null>(null);
  const [editProject, setEditProject] = useState<CplProject | "new" | null>(null);
  const [deleting, setDeleting] = useState<{ kind: "sub" | "project"; id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!allowed) return <EmptyState icon={IndianRupee} title="Cost Per Lead isn't turned on for you" text="Ask Admin to switch on Cost Per Lead." />;
  const d = q.data;
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await (deleting.kind === "sub" ? api.cplSubscriptionDelete(deleting.id) : api.cplProjectDelete(deleting.id));
      toast("Removed."); setDeleting(null); q.reload();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const alias = async (crmName: string, sourceId: string) => {
    try { await api.cplAliasSave(crmName, sourceId || null); toast(sourceId ? "Matched." : "Match removed."); q.reload(); } catch (e) { toast(errorMessage(e), "error"); }
  };
  const platformOpts = (d?.platforms ?? []).map((p) => ({ value: p.id, label: p.name }));

  return (
    <div className="space-y-4 pb-20">
      <PageHeader title="Cost Per Lead" subtitle="What each lead costs, per platform and per project."
        actions={<div className="flex flex-wrap gap-2">
          <CplUploadButton onDone={q.reload} />
          {tab === "subscriptions" && <PrimaryButton onClick={() => setEditSub("new")}><Plus className="h-4 w-4" />Add subscription</PrimaryButton>}
          {tab === "projects" && <PrimaryButton onClick={() => setEditProject("new")}><Plus className="h-4 w-4" />Add project</PrimaryButton>}
        </div>} />

      {q.error ? <ErrorBanner message={q.error} onRetry={q.reload} /> : !d ? <Skeleton className="h-48" /> : <>
        <p className="text-sm text-ink-muted" data-upload-info>
          {d.upload ? <>CRM data: {d.upload.totalRows.toLocaleString("en-IN")} leads · uploaded {crmWhen(d.upload.uploadedAt)}{d.upload.by ? ` by ${d.upload.by}` : ""}
            {!d.upload.dated && " · no Created Date column, so every lead counts in every period"}</>
            : "No CRM data uploaded yet: upload the CRM master data to count leads."}
        </p>
        {d.upload && d.upload.unmatched.length > 0 && (
          <div className="rounded-xl border border-status-warning/40 bg-status-warningBg p-3 text-sm" data-unmatched-box>
            <p className="flex items-center gap-1.5 font-medium text-ink"><AlertTriangle className="h-4 w-4 text-status-warning" />CRM sources not matched to a platform (left out)</p>
            <ul className="mt-2 space-y-1.5">
              {d.upload.unmatched.map((u) => (
                <li key={u.source} className="flex flex-wrap items-center gap-2" data-unmatched={u.source}>
                  <span className="min-w-0 flex-1"><span className="capitalize">{u.source}</span> <span className="text-ink-faint">· {u.leads} leads</span></span>
                  {/* draft-exempt: saves on pick */}
                  <Select value="" onChange={(v) => alias(u.source, v)} ariaLabel={`Platform for ${u.source}`} placeholder="Count it for…" autoSingle={false} options={platformOpts} />
                </li>))}
            </ul>
          </div>
        )}

        <Tabs value={tab} onChange={setTab} tabs={[
          { value: "platforms", label: "Platforms", count: d.summary.length },
          { value: "subscriptions", label: "Subscriptions", short: "Subs", count: d.subscriptions.length },
          { value: "projects", label: "Projects", count: d.projects.length },
        ]} />

        {tab === "platforms" && (!d.summary.length ? <EmptyState icon={IndianRupee} title="No subscriptions yet" text="Add a platform subscription to see its cost per lead." /> : (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Cost per lead by platform">
              <thead className={tableHeadCls}><tr>
                <th className="px-3 py-2.5">Platform</th><th className="px-3 py-2.5 text-right">Subscriptions</th><th className="px-3 py-2.5 text-right">Projects used</th>
                <th className="px-3 py-2.5 text-right">Cost</th><th className="px-3 py-2.5 text-right">Leads</th><th className="px-3 py-2.5 text-right">CPL</th></tr></thead>
              <tbody>{d.summary.map((p) => (
                <tr key={p.sourceId} className="border-b border-surface-border last:border-0" data-platform={p.platform}>
                  <td className={`${td} font-medium text-ink`}>{p.platform}</td><td className={num}>{p.subscriptions}</td><td className={num}>{p.used} / {p.total}</td>
                  <td className={num}>{rupees(p.cost)}</td><td className={num} data-leads>{p.leads}</td><td className={`${num} font-semibold text-ink`} data-cpl>{rupees(p.cpl)}</td>
                </tr>))}</tbody>
            </table>
            <p className="border-t border-surface-border px-3 py-2 text-xs text-ink-faint">CPL = total subscription cost ÷ leads from that source during its subscriptions.</p>
          </Card>
        ))}

        {tab === "subscriptions" && (!d.subscriptions.length ? <EmptyState icon={IndianRupee} title="No subscriptions yet" action={<PrimaryButton onClick={() => setEditSub("new")}><Plus className="h-4 w-4" />Add subscription</PrimaryButton>} /> : (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Subscriptions">
              <thead className={tableHeadCls}><tr>{["Platform", "Status", "Activation", "Ends", "Months", "Cost", "Projects", "Project validity", "Cost / project", "Leads", "CPL", ""].map((h, i) =>
                <th key={h || i} className={`whitespace-nowrap px-3 py-2.5 ${i >= 4 && i <= 10 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody>{d.subscriptions.map((s) => (
                <tr key={s.id} className="border-b border-surface-border last:border-0" data-sub={s.platform}>
                  <td className={`${td} font-medium text-ink`}>{s.platform}</td><td className={td}><Status s={s.status} /></td>
                  <td className={`${td} text-ink-muted`}>{formatDate(s.activationDate)}</td><td className={`${td} text-ink-muted`} data-end>{formatDate(s.endDate)}</td>
                  <td className={num}>{s.validityMonths}</td><td className={num}>{rupees(s.cost)}</td><td className={num} data-used>{s.used} / {s.projects}</td>
                  <td className={num}>{s.validityDays} days</td><td className={num}>{rupees(s.costPerProject)}</td><td className={num}>{s.leads}</td>
                  <td className={`${num} font-semibold text-ink`}>{rupees(s.cpl)}</td>
                  <td className="px-2 py-1.5"><div className="flex">
                    <IconBtn label={`Edit ${s.platform} subscription`} onClick={() => setEditSub(s)}><Pencil className="h-4 w-4" /></IconBtn>
                    {s.used === 0 && <IconBtn danger label={`Remove ${s.platform} subscription`} onClick={() => setDeleting({ kind: "sub", id: s.id, label: `${s.platform} subscription from ${formatDate(s.activationDate)}` })}><Trash2 className="h-4 w-4" /></IconBtn>}
                  </div></td>
                </tr>))}</tbody>
            </table>
          </Card>
        ))}

        {tab === "projects" && (!d.projects.length ? <EmptyState icon={IndianRupee} title="No projects yet" text="Add a project with its name and platform; the dates come from the platform's subscription."
          action={<PrimaryButton onClick={() => setEditProject("new")}><Plus className="h-4 w-4" />Add project</PrimaryButton>} /> : (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Projects">
              <thead className={tableHeadCls}><tr>{["Project", "Platform", "Status", "Activation", "Termination", "Cost", "Leads", "CPL", ""].map((h, i) =>
                <th key={h || i} className={`whitespace-nowrap px-3 py-2.5 ${i >= 5 && i <= 7 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody>{d.projects.map((p) => (
                <tr key={p.id} className="border-b border-surface-border last:border-0" data-project={p.name}>
                  <td className={`${td} font-medium text-ink`}>{p.name}</td><td className={`${td} text-ink-muted`}>{p.platform}</td><td className={td}><Status s={p.status} /></td>
                  <td className={`${td} text-ink-muted`} data-activation>{formatDate(p.activationDate)}</td><td className={`${td} text-ink-muted`} data-termination>{formatDate(p.terminationDate)}</td>
                  <td className={num}>{rupees(p.cost)}</td><td className={num} data-leads>{p.leads}</td><td className={`${num} font-semibold text-ink`} data-cpl>{rupees(p.cpl)}</td>
                  <td className="px-2 py-1.5"><div className="flex">
                    <IconBtn label={`Edit ${p.name}`} onClick={() => setEditProject(p)}><Pencil className="h-4 w-4" /></IconBtn>
                    <IconBtn danger label={`Remove ${p.name}`} onClick={() => setDeleting({ kind: "project", id: p.id, label: `${p.name} (${p.platform})` })}><Trash2 className="h-4 w-4" /></IconBtn>
                  </div></td>
                </tr>))}</tbody>
            </table>
            <p className="border-t border-surface-border px-3 py-2 text-xs text-ink-faint">Cost = subscription cost ÷ projects in the package. Leads = CRM leads with this source and project between its dates.</p>
          </Card>
        ))}
      </>}

      {editSub && d && <SubscriptionForm sub={editSub === "new" ? null : editSub} data={d} onClose={() => setEditSub(null)} onSaved={() => { setEditSub(null); q.reload(); }} />}
      {editProject && d && <ProjectForm project={editProject === "new" ? null : editProject} data={d} onClose={() => setEditProject(null)} onSaved={() => { setEditProject(null); q.reload(); }} />}
      {deleting && (
        <Modal open onClose={() => setDeleting(null)} title={`Remove ${deleting.label}?`} size="sm"
          footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setDeleting(null)}>Cancel</SecondaryButton>
            <PrimaryButton className="bg-status-danger hover:bg-status-danger/90" disabled={busy} onClick={remove}>Remove</PrimaryButton></div>}>
          <p className="text-sm text-ink-muted">This can't be undone.</p>
        </Modal>
      )}
    </div>
  );
}
