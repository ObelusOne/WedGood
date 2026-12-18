/**
 * The short, fixed list of things a wedding needs, and who usually covers each (VEN-2, ADR-049).
 * A venue or vendor record says, per need, whether it is included, extra cost, must use theirs or
 * not offered. Detail such as tables or chairs is added as items inside a need, never as a setting
 * that hides anything. The keys match the database check `app_private.is_need`.
 */
import type { VendorCategory } from "@/domain/candidates/categories";

export const NEED_KEYS = [
  "food",
  "bar",
  "cake",
  "florals",
  "rentals",
  "linens",
  "lighting",
  "music",
  "photography",
  "coordination",
  "lodging",
  "getting_ready",
  "transport",
  "staffing",
  "setup_cleanup",
] as const;
export type NeedKey = (typeof NEED_KEYS)[number];

/** Items with a known meaning, so quantities can be compared with guests and tables later. */
export const ITEM_KEYS = [
  "tables",
  "chairs",
  "place_settings",
  "glassware",
  "tent",
  "dance_floor",
  "tablecloths",
  "napkins",
  "uplighting",
  "string_lights",
] as const;
export type ItemKey = (typeof ITEM_KEYS)[number];

export type Need = {
  key: NeedKey;
  label: string;
  /** A short hint of what it covers, shown under the label. */
  hint: string;
  /** The kind of vendor to look for when this need is open; null when no single kind provides it. */
  lookFor: VendorCategory | null;
  /** Items people commonly list inside this need. Any other name can be typed. */
  items: readonly { key: ItemKey; label: string }[];
};

export const NEEDS: readonly Need[] = [
  { key: "food", label: "Food", hint: "Meals and catering", lookFor: "caterer", items: [] },
  {
    key: "bar",
    label: "Bar and drinks",
    hint: "Bar service, drinks",
    lookFor: "caterer",
    items: [],
  },
  {
    key: "cake",
    label: "Cake and desserts",
    hint: "Cake, dessert table",
    lookFor: "bakery",
    items: [],
  },
  {
    key: "florals",
    label: "Flowers",
    hint: "Bouquets, centerpieces",
    lookFor: "florist",
    items: [],
  },
  {
    key: "rentals",
    label: "Rentals",
    hint: "Tables, chairs, place settings",
    lookFor: "rentals",
    items: [
      { key: "tables", label: "Tables" },
      { key: "chairs", label: "Chairs" },
      { key: "place_settings", label: "Place settings" },
      { key: "glassware", label: "Glassware" },
      { key: "tent", label: "Tent" },
      { key: "dance_floor", label: "Dance floor" },
    ],
  },
  {
    key: "linens",
    label: "Linens",
    hint: "Tablecloths, napkins",
    lookFor: "rentals",
    items: [
      { key: "tablecloths", label: "Tablecloths" },
      { key: "napkins", label: "Napkins" },
    ],
  },
  {
    key: "lighting",
    label: "Lighting",
    hint: "Uplighting, string lights",
    lookFor: "rentals",
    items: [
      { key: "uplighting", label: "Uplighting" },
      { key: "string_lights", label: "String lights" },
    ],
  },
  {
    key: "music",
    label: "Music and sound",
    hint: "DJ, band, sound system",
    lookFor: "music",
    items: [],
  },
  {
    key: "photography",
    label: "Photography",
    hint: "Photos of the day",
    lookFor: "photographer",
    items: [],
  },
  {
    key: "coordination",
    label: "Coordination",
    hint: "Day-of or full planning",
    lookFor: "planner",
    items: [],
  },
  { key: "lodging", label: "Guest rooms", hint: "Rooms for guests", lookFor: null, items: [] },
  {
    key: "getting_ready",
    label: "Getting-ready space",
    hint: "A room to get ready in",
    lookFor: null,
    items: [],
  },
  {
    key: "transport",
    label: "Transportation",
    hint: "Shuttles, cars",
    lookFor: "transportation",
    items: [],
  },
  {
    key: "staffing",
    label: "Staff and service",
    hint: "Servers, bartenders, attendants",
    lookFor: "caterer",
    items: [],
  },
  {
    key: "setup_cleanup",
    label: "Setup and cleanup",
    hint: "Before and after the event",
    lookFor: null,
    items: [],
  },
];

const BY_KEY = new Map<string, Need>(NEEDS.map((n) => [n.key, n]));

export function isNeedKey(value: unknown): value is NeedKey {
  return typeof value === "string" && BY_KEY.has(value);
}

export function isItemKey(value: unknown): value is ItemKey {
  return typeof value === "string" && (ITEM_KEYS as readonly string[]).includes(value);
}

export function needOf(key: NeedKey): Need {
  return BY_KEY.get(key)!;
}

export function needLabel(key: string): string {
  return BY_KEY.get(key)?.label ?? "Something else";
}

export const INCLUSION_STATUSES = [
  { value: "included", label: "Included" },
  { value: "extra", label: "Extra cost" },
  { value: "must_use", label: "Must use theirs" },
  { value: "not_offered", label: "Not offered" },
] as const;
export type InclusionStatus = (typeof INCLUSION_STATUSES)[number]["value"];

export function isInclusionStatus(value: unknown): value is InclusionStatus {
  return INCLUSION_STATUSES.some((s) => s.value === value);
}

export function inclusionStatusLabel(status: InclusionStatus): string {
  return INCLUSION_STATUSES.find((s) => s.value === status)!.label;
}

/** The description given to a quote line priced from the What's included tab. */
export function extraLineDescription(key: NeedKey): string {
  return `${needOf(key).label} (extra)`;
}

/**
 * The one need each kind of vendor covers just by being chosen or booked, unless its What's
 * included tab says otherwise. Other needs (a caterer's bar, a rental company's lighting) count only
 * when marked on the record, so nothing is assumed.
 */
export const CATEGORY_NEED: Readonly<Partial<Record<string, NeedKey>>> = {
  caterer: "food",
  bakery: "cake",
  florist: "florals",
  rentals: "rentals",
  music: "music",
  photographer: "photography",
  planner: "coordination",
  transportation: "transport",
};

export const WEDDING_NEED_STATUSES = [
  { value: "diy", label: "We'll handle it", hint: "Family, friends or us" },
  { value: "not_needed", label: "Not needed", hint: "We're leaving it out" },
] as const;
export type WeddingNeedStatus = (typeof WEDDING_NEED_STATUSES)[number]["value"];

export function isWeddingNeedStatus(value: unknown): value is WeddingNeedStatus {
  return WEDDING_NEED_STATUSES.some((s) => s.value === value);
}
