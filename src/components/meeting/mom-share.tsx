"use client";

import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { FitWidth } from "@/components/ui/fit-width";
import { LogoIcon } from "@/components/ui/logo";
import { useToast } from "@/components/ui/toast";
import { formatDate } from "@/lib/utils";
import type { MeetingMom } from "@/types";
import { groupOrder } from "@/components/meeting/meeting-parts";

/** Meeting MoM → Share: the day's full MoM as one image (for the owner on WhatsApp). On a phone it opens the share sheet. */
export function MomShare({ m, onClose }: { m: MeetingMom; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<Promise<File | null> | null>(null);
  const name = `Y2B_Meeting_MoM_${m.date}.png`;
  const people = [...m.people].sort((a, b) => groupOrder(a.groups[0] ?? "Other", b.groups[0] ?? "Other") || a.name.localeCompare(b.name));
  const render = () => {
    if (!fileRef.current) fileRef.current = (async () => {
      if (!ref.current) return null;
      const { toBlob } = await import("html-to-image");
      await document.fonts?.ready;
      const blob = await toBlob(ref.current, { pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true });
      return blob ? new File([blob], name, { type: "image/png" }) : null;
    })().catch(() => null);
    return fileRef.current;
  };
  // Phones need the image ready before the tap (share sheet), so draw it as soon as the preview shows.
  useEffect(() => { const t = window.setTimeout(render, 300); return () => window.clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const share = async () => {
    setBusy(true);
    try {
      const file = await render();
      if (!file) return toast("Couldn't make the image.", "error");
      if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `Meeting MoM ${formatDate(m.date)}` }); return; }
        catch (e) { if ((e as Error).name === "AbortError") return; }
      }
      const url = URL.createObjectURL(file); const a = document.createElement("a"); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } finally { setBusy(false); }
  };
  const cell = "border-t border-surface-border px-2.5 py-2 align-top";
  return (
    <Modal open onClose={onClose} title="Share MoM" size="lg"
      footer={<div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onClose}>Close</SecondaryButton>
        <PrimaryButton onClick={share} disabled={busy}><Download className="h-4 w-4" />{busy ? "Preparing…" : "Share / Download"}</PrimaryButton>
      </div>}>
      <FitWidth width={1400}>
        <div ref={ref} data-mom-image className="w-[1400px] space-y-5 bg-white px-7 py-6 text-ink">
          <div className="flex items-center gap-4">
            <LogoIcon size={56} />
            <div>
              <p className="text-2xl font-bold">Morning Meeting MoM</p>
              <p className="text-lg text-ink-muted">{formatDate(m.date, { weekday: true })}{m.host ? ` · Host: ${m.host}` : ""}</p>
            </div>
          </div>
          {m.notes.trim() && <p className="whitespace-pre-wrap rounded-xl bg-brand-soft px-4 py-3 text-[17px] text-ink">{m.notes}</p>}
          <table className="w-full overflow-hidden rounded-xl border border-surface-border text-[15px]">
            <thead><tr className="bg-ink text-left text-[13px] leading-tight text-white">
              {["Name", "Visits today", "Expected closures", "Builder / other meeting", "Leads", "Suggestion", "Requirements", "Remarks", "To Do"].map((h) => <th key={h} className="px-2.5 py-2.5 align-bottom font-medium">{h}</th>)}
            </tr></thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td className={`${cell} w-[170px]`}><span className="font-semibold">{p.name}</span>
                    <span className="block text-[12px] text-ink-faint">{p.groups.join(", ")}{p.off ? ` · ${p.off}` : ""}</span>
                    {p.absent && <span className="mt-1 inline-block rounded-full bg-status-dangerBg px-2 py-0.5 text-[12px] font-semibold text-status-danger">Not attended</span>}</td>
                  <td className={`${cell} text-center tabular-nums`}>{p.answers?.visits_today ?? "-"}</td>
                  <td className={`${cell} text-center font-semibold tabular-nums`}>{p.expected ?? "-"}</td>
                  {[p.answers?.builder_meeting, [p.answers?.lead_quality, p.answers?.lead_note].filter(Boolean).join(" · "), p.answers?.suggestion, p.answers?.requirements, p.answers?.remarks].map((v, i) => (
                    <td key={i} className={`${cell} whitespace-pre-wrap break-words text-ink-muted`}>{v || "-"}</td>
                  ))}
                  <td className={`${cell} text-ink-muted`}>{p.todos?.length ? p.todos.map((t, k) => <span key={k} className={t.done ? "block line-through" : "block"}>{t.task}</span>) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-center text-sm text-ink-faint">Yes2Broker · Morning Meeting · {formatDate(m.date)}</p>
        </div>
      </FitWidth>
    </Modal>
  );
}
