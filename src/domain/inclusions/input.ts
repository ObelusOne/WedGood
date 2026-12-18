/**
 * Form input for the What's included tab (VEN-2). Pure: the server action calls this, and the
 * database checks the same limits again.
 */
import { parseMajorToMinor } from "@/domain/wedding/settings";
import {
  isInclusionStatus,
  needOf,
  type InclusionStatus,
  type ItemKey,
  type NeedKey,
} from "./needs";
import { needsPrice } from "./inclusions";

export const MAX_NOTE = 300;
export const MAX_ITEM_LABEL = 80;
export const MAX_QUANTITY = 100_000;
export const MAX_ITEMS_PER_NEED = 30;
const MAX_PRICE_MINOR = 100_000_000;

export type InclusionField =
  "status" | "quantity" | "note" | "priceMode" | "price" | "priceQuantity";
export type ItemField = "label" | "quantity" | "note";

const t = (v: string | null | undefined) => (v ?? "").trim();

/** Blank is null; a whole number 1–100,000 otherwise; undefined when it isn't one. */
export function parseQuantity(raw: string | null | undefined): number | null | undefined {
  const text = t(raw).replace(/,/g, "");
  if (text === "") return null;
  if (!/^\d{1,6}$/.test(text)) return undefined;
  const n = Number(text);
  return n >= 1 && n <= MAX_QUANTITY ? n : undefined;
}

export type InclusionInput = {
  status: InclusionStatus;
  quantity: number | null;
  note: string | null;
  /** Present when the price is edited here (extra cost or must use theirs, and the form had it). */
  price: {
    mode: "fixed" | "per_guest" | "quantity";
    amountMinor: number | null;
    quantity: number | null;
  } | null;
};

/**
 * `withPrice`: the form showed the price fields. `hasPricedLine`: the quote already prices this need
 * on a line. A blank price with no line yet is left alone, so marking a need "extra cost" without a
 * figure never creates an empty quote; a blank price on an existing line makes it unknown again.
 */
export function parseInclusionInput(
  raw: Partial<Record<InclusionField, string | null | undefined>> & {
    withPrice: boolean;
    hasPricedLine?: boolean;
  },
  currency: string,
):
  | { ok: true; value: InclusionInput }
  | { ok: false; errors: Partial<Record<InclusionField, string>> } {
  const errors: Partial<Record<InclusionField, string>> = {};
  const status = t(raw.status);
  if (!isInclusionStatus(status)) errors.status = "Choose one.";

  const quantity = parseQuantity(raw.quantity);
  if (quantity === undefined) errors.quantity = "Enter a whole number, or leave it blank.";
  const note = t(raw.note).replace(/\s+/g, " ");
  if (note.length > MAX_NOTE) errors.note = `Keep the note under ${MAX_NOTE} characters.`;

  let price: InclusionInput["price"] = null;
  if (raw.withPrice && isInclusionStatus(status) && needsPrice(status)) {
    const mode = t(raw.priceMode);
    if (mode !== "fixed" && mode !== "per_guest" && mode !== "quantity") {
      errors.priceMode = "Choose how it is priced.";
    }
    const amount = parseMajorToMinor(t(raw.price), currency);
    if (amount === undefined || (amount !== null && amount > MAX_PRICE_MINOR)) {
      errors.price = "Enter an amount like 1500 or 12.50, or leave it blank if you don't know.";
    }
    let unitCount: number | null | undefined = null;
    if (mode === "quantity") {
      unitCount = parseQuantity(raw.priceQuantity);
      if (unitCount === undefined)
        errors.priceQuantity = "Enter a whole number, or leave it blank.";
    }
    if (
      (mode === "fixed" || mode === "per_guest" || mode === "quantity") &&
      amount !== undefined &&
      unitCount !== undefined &&
      !(amount !== null && amount > MAX_PRICE_MINOR)
    ) {
      const blank = amount === null && unitCount === null;
      if (!blank || raw.hasPricedLine) price = { mode, amountMinor: amount, quantity: unitCount };
    }
  }

  if (Object.keys(errors).length > 0 || !isInclusionStatus(status) || quantity === undefined) {
    return { ok: false, errors };
  }
  return { ok: true, value: { status, quantity, note: note === "" ? null : note, price } };
}

export type ItemInput = {
  itemKey: ItemKey | null;
  label: string;
  quantity: number | null;
  note: string | null;
};

/**
 * An item inside a need. A name that matches one of the need's usual items ("chairs") is tied to
 * it, so its quantity can be compared with guests and tables; any other name is kept as typed.
 */
export function parseItemInput(
  raw: Partial<Record<ItemField, string | null | undefined>>,
  need: NeedKey,
): { ok: true; value: ItemInput } | { ok: false; errors: Partial<Record<ItemField, string>> } {
  const errors: Partial<Record<ItemField, string>> = {};
  const label = t(raw.label).replace(/\s+/g, " ");
  if (label === "") errors.label = "Name the item, for example Chairs.";
  else if (label.length > MAX_ITEM_LABEL)
    errors.label = `Keep the name under ${MAX_ITEM_LABEL} characters.`;
  const quantity = parseQuantity(raw.quantity);
  if (quantity === undefined) errors.quantity = "Enter a whole number, or leave it blank.";
  const note = t(raw.note).replace(/\s+/g, " ");
  if (note.length > MAX_NOTE) errors.note = `Keep the note under ${MAX_NOTE} characters.`;
  const known = needOf(need).items.find((i) => i.label.toLowerCase() === label.toLowerCase());
  if (Object.keys(errors).length > 0 || quantity === undefined) return { ok: false, errors };
  return {
    ok: true,
    value: {
      itemKey: known?.key ?? null,
      label: known?.label ?? label,
      quantity,
      note: note === "" ? null : note,
    },
  };
}
