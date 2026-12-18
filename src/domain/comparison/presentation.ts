/**
 * How a quote comparison reads (RD-04C). Pure. Nothing here changes `evaluateComparison` or what a
 * decision snapshot stores: ranks keep their stable order (docs/07-DOMAIN-RULES.md "Tie stable by
 * user sort or name"), but two options with the same score are never presented as first and second.
 */
import type { PipelineStage } from "@/domain/proposals/stages";
import type { OptionEvaluation } from "./evaluate";

export type RankLabel = { position: number; tied: boolean; text: string };

/**
 * Each ranked option's label: "Ranked #1", or "Tied for #2" when another ranked option has the same
 * score. A tie takes the best position of its group (1, 2, 2, 4). Unranked options are absent.
 */
export function rankLabels(options: readonly OptionEvaluation[]): Map<string, RankLabel> {
  const ranked = options
    .filter((o) => o.rank !== null && o.score.status === "scored")
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const scoreOf = (o: OptionEvaluation) => (o.score.status === "scored" ? o.score.score : null);
  const out = new Map<string, RankLabel>();
  for (const o of ranked) {
    const score = scoreOf(o);
    const group = ranked.filter((x) => scoreOf(x) === score);
    const position = Math.min(...group.map((x) => x.rank ?? Infinity));
    const tied = group.length > 1;
    out.set(o.id, { position, tied, text: tied ? `Tied for #${position}` : `Ranked #${position}` });
  }
  return out;
}

export type DecisionStep = {
  key: "preferred" | "chosen" | "booked";
  label: string;
  done: boolean;
};

/**
 * The three separate steps after a comparison (docs/18-UX-COPY-AND-DEMO.md "Selection and
 * booking"): a preferred quote is only a preference, Mark as chosen records the decision on the
 * venue or vendor, and Record booking records an agreement that already exists. Each is shown as
 * done only from its own fact: the comparison's decision, then the record's stage.
 */
export function decisionSteps(stage: PipelineStage | null): {
  steps: DecisionStep[];
  next: "choose" | "book" | null;
} {
  const chosen = stage === "chosen" || stage === "booked";
  const booked = stage === "booked";
  const open = stage !== null && stage !== "declined" && stage !== "cancelled";
  return {
    steps: [
      { key: "preferred", label: "Preferred quote", done: true },
      { key: "chosen", label: "Marked as chosen", done: chosen },
      { key: "booked", label: "Booking recorded", done: booked },
    ],
    next: !open || booked ? null : chosen ? "book" : "choose",
  };
}
