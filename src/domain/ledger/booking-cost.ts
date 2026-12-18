import { CATEGORY_NEED, type NeedKey } from "@/domain/inclusions/needs";
import { SUGGESTED_CATEGORIES } from "@/domain/budget/input";

/**
 * Where a booking's own budget cost goes (FLOW-1, ADR-050): the vendor's kind maps onto one of the
 * suggested budget categories. A fixed table, never a guess from names; the couple can change the
 * category in the booking form and edit the cost afterwards.
 */
type BudgetCategoryName = (typeof SUGGESTED_CATEGORIES)[number];

const KIND_TO_BUDGET: Readonly<Record<string, BudgetCategoryName>> = {
  venue: "Venue",
  caterer: "Catering and bar",
  bakery: "Catering and bar",
  photographer: "Photography and video",
  videographer: "Photography and video",
  attire: "Attire and beauty",
  beauty: "Attire and beauty",
  florist: "Flowers and decor",
  rentals: "Flowers and decor",
  music: "Music and entertainment",
  stationery: "Stationery",
  transportation: "Transport and lodging",
  planner: "Other",
  officiant: "Other",
  other: "Other",
};

/** The suggested budget category for a venue (`"venue"`) or a vendor category. */
export function budgetCategoryFor(category: string): BudgetCategoryName {
  return KIND_TO_BUDGET[category] ?? "Other";
}

/** The need the created cost estimates, so comparisons can price it (VEN-2). Venues have none. */
export function bookingCostNeed(category: string): NeedKey | null {
  return category === "venue" ? null : (CATEGORY_NEED[category] ?? null);
}

export type CategoryChoice = { value: string; label: string };

/**
 * Category options for the booking's own cost: the wedding's active categories first, then the
 * suggested names not used yet, all by name (the server reuses a category with that name or creates
 * it). The suggested one for this vendor is always present.
 */
export function bookingCategoryChoices(
  existing: readonly { name: string }[],
  suggested: string,
): CategoryChoice[] {
  const seen = new Set<string>();
  const out: CategoryChoice[] = [];
  const add = (name: string, label = name) => {
    const key = name.toLocaleLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ value: name, label });
  };
  for (const c of existing) add(c.name);
  for (const name of SUGGESTED_CATEGORIES) add(name, `${name} (new)`);
  add(suggested, `${suggested} (new)`);
  return out;
}

/** The existing category matching the suggestion, compared without case, else the suggestion. */
export function defaultBookingCategory(
  existing: readonly { name: string }[],
  suggested: string,
): string {
  return (
    existing.find((c) => c.name.toLocaleLowerCase() === suggested.toLocaleLowerCase())?.name ??
    suggested
  );
}
