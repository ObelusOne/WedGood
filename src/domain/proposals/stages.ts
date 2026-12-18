/**
 * Vendor pipeline stages (docs/06-DATA-MODEL.md). "booked" and "cancelled" are part of the
 * vocabulary but are only reachable through the booking flow (R1-07), which needs a reviewed
 * commitment, so the pipeline controls here never offer them. "chosen" (ADR-049) is reached only
 * by an explicit choice (`choose_candidate`), never from the status dropdown or a bulk change, but a
 * chosen record can be moved back to any open status. Chosen is never a commitment.
 */
export const PIPELINE_STAGES = [
  { value: "saved", label: "Saved", hint: "On your list" },
  { value: "contacted", label: "Contacted", hint: "You've reached out" },
  { value: "proposal_received", label: "Proposal received", hint: "They sent a quote" },
  { value: "considering", label: "Considering", hint: "Seriously weighing them" },
  { value: "chosen", label: "Chosen", hint: "The one, not booked yet" },
  { value: "booked", label: "Booked", hint: "Recorded with a commitment" },
  { value: "declined", label: "Passed", hint: "Not moving forward" },
  { value: "cancelled", label: "Cancelled", hint: "Booking was cancelled" },
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number]["value"];

/** Stages a person can move a venue or vendor to today. */
export const MOVABLE_STAGES: readonly PipelineStage[] = [
  "saved",
  "contacted",
  "proposal_received",
  "considering",
  "declined",
];

export function isPipelineStage(value: unknown): value is PipelineStage {
  return PIPELINE_STAGES.some((s) => s.value === value);
}

export function stageLabel(stage: string): string {
  return PIPELINE_STAGES.find((s) => s.value === stage)?.label ?? "Saved";
}

/**
 * Open stages (chosen included) move freely among each other and to "declined"; "declined" can be
 * reopened. Nothing moves to "chosen" here (that is `canChoose`). Booked and cancelled records are
 * never changed by this control.
 */
export function canMoveStage(from: PipelineStage, to: PipelineStage): boolean {
  if (from === "booked" || from === "cancelled") return false;
  return MOVABLE_STAGES.includes(to);
}

/** Whether a record can be marked as chosen: anything not booked or cancelled. */
export function canChoose(from: PipelineStage): boolean {
  return from !== "booked" && from !== "cancelled";
}

/** Stages on which a courtesy hold date can be kept: open and not yet booked. */
export function canHold(stage: PipelineStage): boolean {
  return stage !== "booked" && stage !== "declined" && stage !== "cancelled";
}

/** Decided: chosen or booked. "Still to choose" no longer asks about a kind that has one. */
export function isDecidedStage(stage: PipelineStage): boolean {
  return stage === "chosen" || stage === "booked";
}

/** Stages the couple is still actively working on (everything but passed/cancelled). */
export function isActiveStage(stage: PipelineStage): boolean {
  return stage !== "declined" && stage !== "cancelled";
}

/** Badge colour per pipeline stage; the label always carries the meaning too. */
export function stageTone(
  stage: string,
): "confirmed" | "pending" | "ceremony" | "info" | "danger" | "neutral" {
  switch (stage) {
    case "contacted":
      return "info";
    case "proposal_received":
      return "info";
    case "considering":
      return "pending";
    case "chosen":
      return "ceremony";
    case "booked":
      return "confirmed";
    case "cancelled":
      return "danger";
    default:
      return "neutral";
  }
}
