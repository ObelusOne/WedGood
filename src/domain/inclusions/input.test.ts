import { describe, expect, it } from "vitest";
import { parseInclusionInput, parseItemInput, parseQuantity } from "./input";

describe("parseQuantity", () => {
  it("accepts blank and whole numbers 1–100,000 only", () => {
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity(" 15 ")).toBe(15);
    expect(parseQuantity("1,200")).toBe(1200);
    expect(parseQuantity("0")).toBeUndefined();
    expect(parseQuantity("2.5")).toBeUndefined();
    expect(parseQuantity("100001")).toBeUndefined();
    expect(parseQuantity("-3")).toBeUndefined();
  });
});

describe("parseInclusionInput", () => {
  it("parses a status with quantity and note and ignores price for included", () => {
    const r = parseInclusionInput(
      {
        status: "included",
        quantity: "15",
        note: "  round   tables ",
        withPrice: true,
        price: "50",
      },
      "USD",
    );
    expect(r).toEqual({
      ok: true,
      value: { status: "included", quantity: 15, note: "round tables", price: null },
    });
  });

  it("doesn't start a quote line for a blank price when the quote has none", () => {
    const r = parseInclusionInput(
      { status: "extra", priceMode: "fixed", price: "", withPrice: true },
      "USD",
    );
    expect(r).toEqual({
      ok: true,
      value: { status: "extra", quantity: null, note: null, price: null },
    });
  });

  it("turns an existing priced line back to unknown when the price is blanked, never zero", () => {
    const r = parseInclusionInput(
      { status: "extra", priceMode: "fixed", price: "", withPrice: true, hasPricedLine: true },
      "USD",
    );
    expect(r).toEqual({
      ok: true,
      value: {
        status: "extra",
        quantity: null,
        note: null,
        price: { mode: "fixed", amountMinor: null, quantity: null },
      },
    });
  });

  it("parses a per-guest must-use price and a price × quantity", () => {
    const perGuest = parseInclusionInput(
      { status: "must_use", priceMode: "per_guest", price: "95.50", withPrice: true },
      "USD",
    );
    expect(perGuest.ok && perGuest.value.price).toEqual({
      mode: "per_guest",
      amountMinor: 9550,
      quantity: null,
    });
    const units = parseInclusionInput(
      { status: "extra", priceMode: "quantity", price: "4", priceQuantity: "150", withPrice: true },
      "USD",
    );
    expect(units.ok && units.value.price).toEqual({
      mode: "quantity",
      amountMinor: 400,
      quantity: 150,
    });
  });

  it("leaves the price alone when the form didn't carry it", () => {
    const r = parseInclusionInput({ status: "extra", price: "10", withPrice: false }, "USD");
    expect(r.ok && r.value.price).toBeNull();
  });

  it("reports bad input field by field", () => {
    const r = parseInclusionInput(
      {
        status: "maybe",
        quantity: "lots",
        note: "x".repeat(301),
        withPrice: true,
      },
      "USD",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["note", "quantity", "status"]);
    const price = parseInclusionInput(
      { status: "extra", priceMode: "monthly", price: "abc", withPrice: true },
      "USD",
    );
    expect(price.ok).toBe(false);
    if (!price.ok) expect(Object.keys(price.errors).sort()).toEqual(["price", "priceMode"]);
    const tooMuch = parseInclusionInput(
      { status: "extra", priceMode: "fixed", price: "1000001", withPrice: true },
      "USD",
    );
    expect(tooMuch.ok).toBe(false);
  });
});

describe("parseItemInput", () => {
  it("ties a usual item to its key, whatever the case", () => {
    expect(parseItemInput({ label: " chairs ", quantity: "150" }, "rentals")).toEqual({
      ok: true,
      value: { itemKey: "chairs", label: "Chairs", quantity: 150, note: null },
    });
  });

  it("keeps any other name as typed, and a usual item of another need untied", () => {
    expect(parseItemInput({ label: "Lounge   furniture" }, "rentals")).toEqual({
      ok: true,
      value: { itemKey: null, label: "Lounge furniture", quantity: null, note: null },
    });
    expect(parseItemInput({ label: "Napkins" }, "rentals")).toMatchObject({
      ok: true,
      value: { itemKey: null },
    });
  });

  it("needs a name and a whole quantity", () => {
    const r = parseItemInput({ label: " ", quantity: "1.5" }, "linens");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["label", "quantity"]);
  });
});
