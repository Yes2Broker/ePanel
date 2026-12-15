import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

/** Up / down against the previous period's rank (nothing when they weren't ranked then). */
export function RankMove({ move, className }: { move: number | null; className?: string }) {
  if (move === null || move === undefined) return null;
  if (move > 0) return <span className={cn("inline-flex items-center text-xs font-semibold text-status-success", className)} title={`Up ${move} from last period`} aria-label={`up ${move}`}><ArrowUp className="h-3.5 w-3.5" aria-hidden />{move}</span>;
  if (move < 0) return <span className={cn("inline-flex items-center text-xs font-semibold text-status-danger", className)} title={`Down ${-move} from last period`} aria-label={`down ${-move}`}><ArrowDown className="h-3.5 w-3.5" aria-hidden />{-move}</span>;
  return <span className={cn("inline-flex items-center text-xs text-ink-faint", className)} title="Same rank as last period" aria-label="no change"><Minus className="h-3.5 w-3.5" aria-hidden /></span>;
}

