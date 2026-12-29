/**
 * Sides (ADR-077, GC-8): who a guest is related to. Each wedding keeps its own short list, which
 * starts as the partners' names plus "Both". A guest has at most one side; a side used by guests
 * can be removed, which clears it from them after a preview. The database (`guest_sides`,
 * `add_guest_side`, `rename_guest_side`, `remove_guest_side`) checks the same limits.
 */
import { cleanLine } from "./import";

/** The most sides a wedding may have. */
export const SIDE_MAX = 6;
/** The longest side name (as long as a partner name). */
export const SIDE_NAME_MAX = 80;

export type GuestSide = {
  id: string;
  name: string;
  version: number;
  /** 1 or 2 while the side follows that partner's name; null otherwise. */
  partner: 1 | 2 | null;
};

/** Reads a stored partner marker. */
export const readSidePartner = (v: number | null | undefined): 1 | 2 | null =>
  v === 1 || v === 2 ? v : null;

/** Checks a new or renamed side's name against the wedding's other sides. */
export function checkSideName(
  raw: string,
  sides: readonly Pick<GuestSide, "id" | "name">[],
  renaming: string | null = null,
): { ok: true; name: string } | { ok: false; error: string } {
  const name = cleanLine(raw);
  if (name === "") return { ok: false, error: "Add a name for this side." };
  if (name.length > SIDE_NAME_MAX)
    return { ok: false, error: `Use ${SIDE_NAME_MAX} characters or fewer.` };
  if (sides.some((s) => s.id !== renaming && s.name.toLowerCase() === name.toLowerCase()))
    return { ok: false, error: "You already have a side with that name." };
  return { ok: true, name };
}

/** The side an imported value names, ignoring case and spaces; null when none matches. */
export function matchSide(
  raw: string,
  sides: readonly Pick<GuestSide, "id" | "name">[],
): string | null {
  const value = cleanLine(raw).toLowerCase();
  if (value === "") return null;
  return sides.find((s) => s.name.toLowerCase() === value)?.id ?? null;
}

/** "Side: Ada", or nothing when the guest has none or the side is unknown. */
export function sideName(
  sideId: string | null | undefined,
  sides: readonly Pick<GuestSide, "id" | "name">[],
): string | null {
  if (!sideId) return null;
  return sides.find((s) => s.id === sideId)?.name ?? null;
}
