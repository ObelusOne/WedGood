import { describe, expect, it } from "vitest";
import { SUGGESTED_CATEGORIES } from "@/domain/budget/input";
import { VENDOR_CATEGORIES } from "@/domain/candidates/categories";
import {
  bookingCategoryChoices,
  bookingCostNeed,
  budgetCategoryFor,
  defaultBookingCategory,
} from "./booking-cost";

describe("budgetCategoryFor", () => {
  it("maps venues and every vendor kind onto a suggested budget category", () => {
    expect(budgetCategoryFor("venue")).toBe("Venue");
    expect(budgetCategoryFor("photographer")).toBe("Photography and video");
    expect(budgetCategoryFor("beauty")).toBe("Attire and beauty");
    for (const c of VENDOR_CATEGORIES) {
      expect(SUGGESTED_CATEGORIES).toContain(budgetCategoryFor(c.value));
    }
    expect(budgetCategoryFor("unheard-of")).toBe("Other");
  });

  it("tags the cost with the vendor's need, never for venues", () => {
    expect(bookingCostNeed("photographer")).toBe("photography");
    expect(bookingCostNeed("venue")).toBeNull();
    expect(bookingCostNeed("officiant")).toBeNull();
  });
});

describe("booking category choices", () => {
  const existing = [{ name: "venue" }, { name: "Dress" }];

  it("lists the wedding's categories first, then unused suggestions marked new, without duplicates", () => {
    const choices = bookingCategoryChoices(existing, "Venue");
    expect(choices.slice(0, 2)).toEqual([
      { value: "venue", label: "venue" },
      { value: "Dress", label: "Dress" },
    ]);
    expect(choices.filter((c) => c.value.toLowerCase() === "venue")).toHaveLength(1);
    expect(choices).toContainEqual({ value: "Stationery", label: "Stationery (new)" });
  });

  it("prefers the existing spelling of the suggested category", () => {
    expect(defaultBookingCategory(existing, "Venue")).toBe("venue");
    expect(defaultBookingCategory(existing, "Stationery")).toBe("Stationery");
  });
});
