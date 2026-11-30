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

## Other standing rules

- The repository is public: never commit real data, keys or `.env*` files.
- Security model: session tokens, security-definer SQL functions, RLS on with no policies,
  role checks in SQL. Never send salary to non-Admins.
- SQL files must be safe on live data and safe to re-run.
- No emojis in the panel; use lucide icons.
