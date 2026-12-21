/**
 * Dietary and access needs as chips and two notes (RF-03B, D10). Pure. The chips write standard
 * phrases into the same two private texts the guest already sends (`dietary`, `accessibility`), so
 * no schema, RPC or projection changes: the couple reads the same fields as before.
 *
 *   dietary        = food chips, then the "Food and allergy notes" text.
 *   accessibility  = "Wheelchair access" if ticked, then the "Other notes" text.
 *
 * The caterer's list is built from `dietary`, so anything about food, including an allergy that no
 * chip names, goes there. The second note is for everything else (an access need, a high chair, a
 * message) and is stored with the access need, so the couple reads it under that heading.
 */
import type { DetailsDraft } from "./rsvp-steps";

export const DIETARY_CHIPS = [
  "Vegetarian",
  "Vegan",
  "Gluten-free",
  "Dairy-free",
  "Nut allergy",
  "Shellfish allergy",
] as const;
export const ACCESS_CHIP = "Wheelchair access";

export type Needs = {
  /** The food chips that are on, in the order they are shown. */
  dietary: readonly string[];
  wheelchair: boolean;
  /** What the guest typed under "Food and allergy notes", without the chips. */
  food: string;
  /** What the guest typed under "Other notes", without the access chip. */
  other: string;
};

const sameChip = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const segments = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");

/** Reads a draft back into chips and notes. Text that is not a chip phrase stays in its own note. */
export function parseNeeds(d: DetailsDraft): Needs {
  const chips = new Set<string>();
  const food: string[] = [];
  for (const seg of segments(d.dietary)) {
    const chip = DIETARY_CHIPS.find((c) => sameChip(c, seg));
    if (chip) chips.add(chip);
    else food.push(seg);
  }
  let wheelchair = false;
  const other: string[] = [];
  for (const seg of segments(d.accessibility)) {
    if (sameChip(ACCESS_CHIP, seg)) wheelchair = true;
    else other.push(seg);
  }
  return {
    dietary: DIETARY_CHIPS.filter((c) => chips.has(c)),
    wheelchair,
    food: food.join(", "),
    other: other.join(", "),
  };
}

/** The draft for chips and notes: chips in their shown order, then what the guest typed. */
export function composeNeeds(n: Needs): DetailsDraft {
  const food = n.food.trim();
  const other = n.other.trim();
  return {
    dietary: [...n.dietary, ...(food === "" ? [] : [food])].join(", "),
    accessibility: [...(n.wheelchair ? [ACCESS_CHIP] : []), ...(other === "" ? [] : [other])].join(
      ", ",
    ),
  };
}

/** True when the person has chosen or typed anything. */
export const hasNeeds = (d: DetailsDraft): boolean =>
  d.dietary.trim() !== "" || d.accessibility.trim() !== "";

/** How much of the stored limit the food chips leave for the food note. */
export function foodRoom(n: Pick<Needs, "dietary">, limit: number): number {
  const chips = n.dietary.join(", ");
  return Math.max(0, limit - (chips === "" ? 0 : chips.length + 2));
}

/** How much of the stored limit the wheelchair chip leaves for the other note. */
export function otherRoom(n: Pick<Needs, "wheelchair">, limit: number): number {
  return Math.max(0, limit - (n.wheelchair ? ACCESS_CHIP.length + 2 : 0));
}
