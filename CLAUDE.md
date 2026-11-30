# ePanel – rules for contributors (and Claude)

## No typed input is ever lost (drafts)

Every form in the panel keeps what the user typed, using the shared draft system in
`src/lib/drafts.tsx`. **Any new form must use it.**

- `useDraft(formKey, value, setValue, { omit })` for a form kept in one state object, or
  `useDraftFields(formKey, { field: [value, setter], ... })` for separate `useState`s.
  Call it after the form's own "reset when opened" effect, so a restored draft wins.
- Wrap the fields in `<DraftForm draft={draft}>`: it notices the first edit and shows
  "Draft saved" with a "Clear" button (asks first).
- `formKey`: what the form is, plus the record id when editing (e.g. `employee:EMP014`,
  `hot-client:new`); `null` while the form is closed. Storage key = employee id + form key,
  so other employees never see it.
- On a successful submit call `draft.clear()` (or `dropDraft(userId, formKey)` from the page
  that saves). Nothing else may remove a draft except Ctrl+Shift+R (all of this employee's
  drafts, `DraftShortcut` in the root layout) and the user's confirmed "Clear".
- Never store passwords, tokens or salary: list them in `omit`.
- Daily Reports use `src/lib/report-draft.ts` (same rules).
- Inputs that are not data entry (search / filter boxes, switches that save on click, file
  pickers, password-only forms) get a comment `// draft-exempt: <reason>`.

`npm test` (scripts/check-drafts.mjs) fails if a component with inputs neither uses the
draft system nor states why it is exempt.

## Single options are picked automatically

Any dropdown / picker with exactly ONE option fills itself with it when it is empty (still
shown and changeable). This lives in the shared pickers, so new forms get it by using them:

- `Select` (src/components/ui/pickers.tsx) auto-selects when the value is empty and the only
  option is a real one. A blank choice in the list ("None", "All", "No project") means blank is
  a valid answer, so nothing is picked. Opt out with `autoSingle={false}` only where picking
  would be wrong.
- Multi pickers (`ChipsInput`) add the single option once per option set, so removing it sticks.
- It is a plain state change, not a user edit: a saved draft still wins, and it never creates a
  draft on its own. Follow-on fills still run (one project picked -> its Location).
- Uploads do the same for blank cells (e.g. Site Visits bulk upload: the group's only member /
  only project), with an amber "filled" note in the preview.
- Any new picker component must follow this rule.

## Other standing rules

- The repository is public: never commit real data, keys or `.env*` files.
- Security model: session tokens, security-definer SQL functions, RLS on with no policies,
  role checks in SQL. Never send salary to non-Admins.
- SQL files must be safe on live data and safe to re-run.
- No emojis in the panel; use lucide icons.
