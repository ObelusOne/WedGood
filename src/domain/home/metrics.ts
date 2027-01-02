/**
 * Home's figures against a goal (tasks done of all tasks, the forecast against the budget target,
 * guests against the guest target), as a share for a thin meter. Pure and presentational: the
 * figures themselves are always printed as text beside the meter.
 */
export type TargetMeter = {
  /** How far along, 0 to 100, capped at the goal. */
  percent: number;
  /** Past the goal: the meter is full and the text says by how much. */
  over: boolean;
};

/** Null when there is no goal to measure against (unknown or not positive), never a guess. */
export function targetMeter(value: number, goal: number | null): TargetMeter | null {
  if (goal === null || !Number.isFinite(goal) || goal <= 0) return null;
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  return { percent: Math.min(100, (safe / goal) * 100), over: safe > goal };
}
