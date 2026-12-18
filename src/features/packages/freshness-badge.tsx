import { Badge } from "@/components/ui/badge";
import type { Freshness } from "@/server/packages/queries";

/** Whether a saved copy still matches the plan. The copy itself never changes. */
export function FreshnessBadge({ state }: { state: Freshness }) {
  if (state === "current") return <Badge tone="confirmed">Matches your plan</Badge>;
  if (state === "stale") return <Badge tone="pending">Plan has changed</Badge>;
  return <Badge>Not checked</Badge>;
}
