/**
 * Rental quantities against the plan (VEN-2 part 3, ADR-049): "Your seating plan for Reception uses
 * 18 tables; Rosewood Hall includes 15." Pure and deterministic.
 *
 * Tables and tablecloths are compared with an event's seating plan; chairs, place settings, glassware
 * and napkins with its planning number (attending guests plus the waiting guests it counts). An item
 * with no quantity, or an event with no figure, is never compared: unknown is not zero. With several
 * events, the one asking for the most decides.
 */
import type { IncludedRow, InclusionItem } from "./inclusions";
import type { ItemKey, NeedKey } from "./needs";

export type EventFigures = {
  eventId: string;
  name: string;
  /** The event's planning number; null when unknown or not shared with this member. */
  guests: number | null;
  /** Tables in the event's seating plan; null when it has no plan (or none with tables). */
  tables: number | null;
};

type Basis = "tables" | "guests";
const BASIS: Partial<Record<ItemKey, Basis>> = {
  tables: "tables",
  tablecloths: "tables",
  chairs: "guests",
  place_settings: "guests",
  glassware: "guests",
  napkins: "guests",
};

export type Demand = { count: number; event: EventFigures; basis: Basis };

/** What the plan asks for of one kind of item: the largest figure across the events. */
export function demandFor(key: ItemKey, events: readonly EventFigures[]): Demand | null {
  const basis = BASIS[key];
  if (!basis) return null;
  let best: Demand | null = null;
  for (const event of events) {
    const count = basis === "tables" ? event.tables : event.guests;
    if (count === null || count <= 0) continue;
    if (!best || count > best.count) best = { count, event, basis };
  }
  return best;
}

export type ItemCheck = {
  itemId: string;
  label: string;
  have: number;
  need: number;
  /** need − have when positive, else 0. */
  short: number;
  /** "Your seating plan for Reception uses 18 tables" or "Reception plans for 120 guests". */
  basisText: string;
};

function basisText(d: Demand): string {
  return d.basis === "tables"
    ? `Your seating plan for ${d.event.name} uses ${d.count} ${d.count === 1 ? "table" : "tables"}`
    : `${d.event.name} plans for ${d.count} ${d.count === 1 ? "guest" : "guests"}`;
}

/** Each item with a known kind and quantity, set against what the plan asks for. */
export function checkItems(
  items: readonly InclusionItem[],
  events: readonly EventFigures[],
): ItemCheck[] {
  const out: ItemCheck[] = [];
  for (const item of items) {
    if (!item.itemKey || item.quantity === null) continue;
    const d = demandFor(item.itemKey, events);
    if (!d) continue;
    out.push({
      itemId: item.id,
      label: item.label,
      have: item.quantity,
      need: d.count,
      short: Math.max(0, d.count - item.quantity),
      basisText: basisText(d),
    });
  }
  return out;
}

/** "Your seating plan for Reception uses 18 tables; Rosewood Hall includes 15." */
export function shortfallText(check: ItemCheck, recordName: string): string {
  return `${check.basisText}; ${recordName} includes ${check.have}. That's ${check.short} short.`;
}

export type ItemSuggestion = {
  need: NeedKey;
  itemKey: ItemKey;
  label: string;
  basisText: string;
};

const SUGGEST: readonly { need: NeedKey; itemKey: ItemKey; label: string }[] = [
  { need: "rentals", itemKey: "tables", label: "Tables" },
  { need: "rentals", itemKey: "chairs", label: "Chairs" },
  { need: "linens", itemKey: "tablecloths", label: "Tablecloths" },
  { need: "linens", itemKey: "napkins", label: "Napkins" },
];

/**
 * Items worth noting, suggested only when they matter: an event has a seating plan, the record
 * covers the need (included, extra cost or must use theirs) and the item isn't listed yet.
 */
export function itemSuggestions(
  rows: readonly IncludedRow[],
  events: readonly EventFigures[],
): ItemSuggestion[] {
  if (!events.some((e) => e.tables !== null && e.tables > 0)) return [];
  const out: ItemSuggestion[] = [];
  for (const s of SUGGEST) {
    const row = rows.find((r) => r.need.key === s.need);
    if (!row || row.from !== "record" || row.status === null || row.status === "not_offered")
      continue;
    if (row.items.some((i) => i.itemKey === s.itemKey)) continue;
    const d = demandFor(s.itemKey, events);
    if (!d) continue;
    out.push({ ...s, basisText: basisText(d) });
  }
  return out;
}
