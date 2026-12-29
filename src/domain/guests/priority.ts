/**
 * Priority tiers on the master guest list (ADR-073, ADR-076). A couple sorts people into Must
 * invite, Would like and If there's room; the guest list's headcount by priority adds the tiers up
 * in turn to show shorter versions of the list. Not set is a tier of its own ("none"), never read
 * as the lowest priority.
 */
export const PRIORITIES = ["must", "want", "maybe"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const isPriority = (v: unknown): v is Priority =>
  typeof v === "string" && (PRIORITIES as readonly string[]).includes(v);

/** A tier to start a draft from: a priority, or guests with none set. */
export type PriorityTier = Priority | "none";
export const PRIORITY_TIERS: readonly PriorityTier[] = [...PRIORITIES, "none"];
export const isPriorityTier = (v: unknown): v is PriorityTier => v === "none" || isPriority(v);

export const PRIORITY_LABELS: Record<Priority, string> = {
  must: "Must invite",
  want: "Would like",
  maybe: "If there's room",
};

export const TIER_LABELS: Record<PriorityTier, string> = { ...PRIORITY_LABELS, none: "Not set" };

/** The tier a guest is in: their priority, or "none". */
export const tierOf = (priority: Priority | null | undefined): PriorityTier => priority ?? "none";

/** Reads a stored priority; anything unknown is not set. */
export const readPriority = (v: string | null | undefined): Priority | null =>
  isPriority(v) ? v : null;
