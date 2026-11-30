"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { useSession } from "@/context/session-context";
import { cn } from "@/lib/utils";

/**
 * Drafts: no typed input is ever lost (CLAUDE.md rule; every form uses this).
 *
 * Every form keeps what the user typed in this browser (localStorage), under
 * `y2b-draft:<employee id>:<form key>` (+ the record id when editing), so it
 * survives a page / tab switch, closing and reopening a popup, a reload, closing
 * the browser, a locked phone, logout / login of the same person and an expired
 * session. Another employee never sees it (their id is different).
 *
 * A draft is removed ONLY when:
 *   (a) the form is submitted successfully  -> draft.clear()
 *   (b) the user presses Ctrl+Shift+R        -> every draft of this employee (DraftShortcut)
 *   (c) the user clicks "Clear" and confirms -> <DraftForm> does it
 *
 * A draft starts at the user's first real edit, so opening an edit form and
 * closing it untouched never leaves a draft behind. Passwords, tokens and salary
 * are never stored (pass them in `omit`).
 */
const PREFIX = "y2b-draft:";
/** Daily Reports keep their own keys (report-draft.ts); Ctrl+Shift+R clears them too. */
const REPORT_PREFIX = "y2b-report-draft:";

const read = <T,>(key: string): T | null => {
  try { const raw = localStorage.getItem(key); if (!raw) return null; const d = JSON.parse(raw); return (d && "data" in d ? d.data : null) as T | null; } catch { return null; }
};
const write = (key: string, data: unknown) => { try { localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data })); } catch { /* full / private mode */ } };
const remove = (key: string) => { try { localStorage.removeItem(key); } catch { /* ignore */ } };

/** One form's draft, from outside the form (e.g. the page that saves it). */
export function dropDraft(employeeId: string | null | undefined, formKey: string) { if (employeeId) remove(`${PREFIX}${employeeId}:${formKey}`); }

/** Every draft of one employee (Ctrl+Shift+R). */
export function clearAllDrafts(employeeId: string) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(`${PREFIX}${employeeId}:`) || k.startsWith(`${REPORT_PREFIX}${employeeId}:`))) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

/** Ctrl+Shift+R (Cmd+Shift+R): clear this employee's drafts, then let the browser reload. Mounted once in the panel. */
export function DraftShortcut() {
  const { user } = useSession();
  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "r") clearAllDrafts(user.id); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [user]);
  return null;
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

type Setter<T> = (v: T | ((prev: T) => T)) => void;
export interface Draft<T> {
  /** The full storage key (null while the form is closed / no user). */
  key: string | null;
  /** A draft is stored for this form right now. */
  saved: boolean;
  /** It was restored when the form opened. */
  restored: boolean;
  /** After a successful submit. */
  clear: () => void;
  /** "Clear" button: forget the draft and put the form back as it was opened. */
  discard: () => void;
  /** Mark the start of a user edit (DraftForm calls it on input / change / click). */
  touch: () => void;
}

/**
 * useDraft(formKey, value, setValue): keep `value` (the form's state) as a draft.
 * formKey: e.g. "hot-client:new" / `employee:edit:${id}`; null = closed (nothing happens).
 * Call it AFTER the form's own "reset when opened" effect, so a restored draft wins.
 */
/** opts.fresh: the form as a brand-new one (its normal defaults) — what "Clear" goes back to. Give it whenever a
 *  default is filled in later (loaded lists, auto-select), else Clear returns to the form as it was opened. */
export function useDraft<T>(formKey: string | null, value: T, setValue: Setter<T>, opts: { omit?: string[]; fresh?: () => T } = {}): Draft<T> {
  const freshRef = useRef(opts.fresh); freshRef.current = opts.fresh;
  const { user } = useSession();
  const key = formKey && user ? `${PREFIX}${user.id}:${formKey}` : null;
  const omit = opts.omit ?? [];
  const strip = useCallback((v: T): T => {
    if (!omit.length || !v || typeof v !== "object" || Array.isArray(v)) return v;
    const o = { ...(v as Record<string, unknown>) };
    for (const f of omit) delete o[f];
    return o as T;
  }, [omit.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef(value); latest.current = value;
  const baseline = useRef<string | null>(null);   // the form as it was before the first edit
  const opened = useRef<T | null>(null);          // what "Clear" goes back to
  const [saved, setSaved] = useState(false);
  const [restored, setRestored] = useState(false);

  // Opened (or another record): restore a stored draft over the form's fresh values.
  useEffect(() => {
    baseline.current = null; opened.current = null; setRestored(false); setSaved(false);
    if (!key) return;
    const d = read<T>(key);
    if (d === null) return;
    setValue((prev) => {
      opened.current = prev;
      return prev && typeof prev === "object" && !Array.isArray(prev) && d && typeof d === "object" && !Array.isArray(d) ? { ...prev, ...d } : d;
    });
    baseline.current = "__restored__"; setRestored(true); setSaved(true);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every change after the first edit is saved at once (on commit, so leaving the page right after typing keeps it).
  const json = JSON.stringify(strip(value));
  useIsoLayoutEffect(() => {
    if (!key || baseline.current === null) return;
    if (baseline.current !== "__restored__" && json === baseline.current) { remove(key); setSaved(false); return; }
    write(key, strip(value)); setSaved(true);
  }, [key, json]); // eslint-disable-line react-hooks/exhaustive-deps

  const touch = useCallback(() => {
    if (!key || baseline.current !== null) return;
    baseline.current = JSON.stringify(strip(latest.current));
    if (opened.current === null) opened.current = latest.current;
  }, [key, strip]);
  const clear = useCallback(() => { if (key) remove(key); baseline.current = null; setSaved(false); setRestored(false); }, [key]);
  const discard = useCallback(() => {
    const back = freshRef.current ? freshRef.current() : opened.current;
    clear();
    if (back !== null) setValue(back);
  }, [clear, setValue]);
  return { key, saved, restored, clear, discard, touch };
}

/**
 * useDraftFields(formKey, { name: [name, setName], leaderId: [leaderId, setLeaderId], ... }):
 * the same as useDraft for a form that keeps each field in its own useState.
 */
export function useDraftFields(formKey: string | null, fields: Record<string, [unknown, (v: never) => void]>, opts: { omit?: string[]; fresh?: () => Record<string, unknown> } = {}) {
  const value = Object.fromEntries(Object.entries(fields).map(([k, [v]]) => [k, v])) as Record<string, unknown>;
  const ref = useRef(fields); ref.current = fields;
  const setValue = useCallback((u: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>)) => {
    const cur = Object.fromEntries(Object.entries(ref.current).map(([k, [v]]) => [k, v])) as Record<string, unknown>;
    const next = typeof u === "function" ? u(cur) : u;
    for (const [k, v] of Object.entries(next ?? {})) (ref.current[k]?.[1] as ((x: unknown) => void) | undefined)?.(v);
  }, []);
  return useDraft<Record<string, unknown>>(formKey, value, setValue, opts);
}

/**
 * Wrap a form's fields: notices the first edit (typing, picking, ticking, also in
 * popups opened from inside), and shows "Draft saved" with a "Clear" button (asks first).
 */
export function DraftForm({ draft, children, className, hint = true }: { draft: Draft<unknown> | Draft<never> | { touch: () => void; saved: boolean; restored: boolean; discard: () => void }; children: React.ReactNode; className?: string; hint?: boolean }) {
  const [asking, setAsking] = useState(false);
  const t = () => draft.touch();
  return (
    <div className={className} data-draft-form onInputCapture={t} onChangeCapture={t} onClickCapture={t} onKeyDownCapture={t}>
      {children}
      {hint && draft.saved && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint" aria-live="polite">
          <span className="inline-flex items-center gap-1" data-draft-saved><Check className="h-3.5 w-3.5 text-status-success" aria-hidden />{draft.restored ? "Draft restored · saved" : "Draft saved"}</span>
          {!asking ? (
            <button type="button" onClick={(e) => { e.stopPropagation(); setAsking(true); }} className="inline-flex items-center gap-1 font-medium text-ink-muted hover:text-ink">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />Clear
            </button>
          ) : (
            <span className={cn("inline-flex items-center gap-2")} role="group" aria-label="Clear draft?">
              <span className="text-ink-muted">Clear what you typed?</span>
              <button type="button" onClick={(e) => { e.stopPropagation(); setAsking(false); draft.discard(); }} className="font-semibold text-status-danger">Yes, clear</button>
              <button type="button" onClick={(e) => { e.stopPropagation(); setAsking(false); }} className="font-medium text-ink-muted">Keep</button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
