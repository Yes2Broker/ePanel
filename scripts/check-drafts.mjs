// Fails if a component with form inputs doesn't use the shared draft system.
// Rule (CLAUDE.md): no typed input is ever lost. Every file with inputs must either
//   - use useDraft(...) from src/lib/drafts.tsx (or report-draft.ts for Daily Reports), or
//   - say why not with a comment:  // draft-exempt: <reason>
//     (e.g. a search / filter box, a switch that saves on click, a password, a file picker).
// UI primitives in src/components/ui (and the shared inputs below) are the building blocks, not forms.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SKIP = ["src/components/ui/", "src/components/employees/suggest-input.tsx", "src/lib/drafts.tsx"];
const INPUT = /<input\b|<textarea\b|<DatePicker\b|<Select\b|<TimePicker\b|<TimeSelect\b|<TimeInput\b|<MonthField\b|<ChipsInput\b|<SuggestInput\b|<CheckRow\b|<Toggle\b|<MultiSelect\b|<PasswordInput\b/;
const OK = /\buseDraft(?:Fields)?\s*\(|report-draft|draft-exempt:\s*\S/;

const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(f) && files.push(p); } };
walk(join(ROOT, "src"));
const bad = [];
for (const f of files) {
  const rel = relative(ROOT, f);
  if (SKIP.some((s) => rel.startsWith(s))) continue;
  const src = readFileSync(f, "utf8");
  if (INPUT.test(src) && !OK.test(src)) bad.push(rel);
}
if (bad.length) {
  console.error("Inputs without the shared draft system (use useDraft + <DraftForm>, or add `// draft-exempt: <reason>`):");
  for (const b of bad) console.error("  - " + b);
  process.exit(1);
}
console.log(`drafts check: ok (${files.length} files)`);
