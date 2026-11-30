"use client";

import Link from "next/link";
import { ListChecks } from "lucide-react";
import { Card } from "@/components/ui/card";

/** Sole Selling projects are now the Projects list on the Lists page (one source for every project name). */
export function ProjectsPanel() {
  return (
    <Card className="max-w-2xl p-4">
      <p className="text-sm text-ink">Projects are managed on the Lists page: add, rename, switch off or merge them there.</p>
      <p className="mt-1 text-xs text-ink-faint">A rename shows on every report at once. Assign people on the Permissions page.</p>
      <Link href="/lists?tab=project" className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-ink px-4 text-sm font-medium text-white"><ListChecks className="h-4 w-4" />Open Lists</Link>
    </Card>
  );
}
