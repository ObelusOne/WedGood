import { describe, expect, it } from "vitest";
import {
  ACCESS_CHIP,
  composeNeeds,
  DIETARY_CHIPS,
  foodRoom,
  hasNeeds,
  otherRoom,
  parseNeeds,
} from "./rsvp-needs";
import { DETAILS_MAX } from "./rsvp-steps";

const needs = (over: Partial<Parameters<typeof composeNeeds>[0]> = {}) => ({
  dietary: [] as string[],
  wheelchair: false,
  food: "",
  other: "",
  ...over,
});

describe("composeNeeds", () => {
  it("writes standard phrases into the two private texts", () => {
    expect(
      composeNeeds(needs({ dietary: ["Vegetarian", "Nut allergy"], wheelchair: true })),
    ).toEqual({ dietary: "Vegetarian, Nut allergy", accessibility: "Wheelchair access" });
  });
  it("keeps the food note with the food chips, where the caterer's list is built", () => {
    expect(composeNeeds(needs({ dietary: ["Vegan"], food: " kiwi allergy " }))).toEqual({
      dietary: "Vegan, kiwi allergy",
      accessibility: "",
    });
    expect(composeNeeds(needs({ food: "no onions" }))).toEqual({
      dietary: "no onions",
      accessibility: "",
    });
  });
  it("keeps the other note apart from food, with the access chip", () => {
    expect(composeNeeds(needs({ other: "a high chair" }))).toEqual({
      dietary: "",
      accessibility: "a high chair",
    });
    expect(composeNeeds(needs({ wheelchair: true, other: "step-free route" }))).toEqual({
      dietary: "",
      accessibility: "Wheelchair access, step-free route",
    });
  });
  it("sends nothing when nothing is chosen", () => {
    expect(composeNeeds(needs({ food: "  ", other: " " }))).toEqual({
      dietary: "",
      accessibility: "",
    });
  });
});

describe("parseNeeds", () => {
  it("reads chips back, in the order they are shown, whatever case they were saved in", () => {
    expect(
      parseNeeds({ dietary: "nut allergy, VEGAN", accessibility: "wheelchair access" }),
    ).toEqual({ dietary: ["Vegan", "Nut allergy"], wheelchair: true, food: "", other: "" });
  });
  it("keeps each note in its own field, commas included", () => {
    expect(parseNeeds({ dietary: "Vegan, kiwi, mango", accessibility: "" }).food).toBe(
      "kiwi, mango",
    );
    expect(parseNeeds({ dietary: "", accessibility: "hearing loop" })).toMatchObject({
      food: "",
      other: "hearing loop",
    });
  });
  it("round-trips every chip with both notes", () => {
    const all = needs({
      dietary: [...DIETARY_CHIPS],
      wheelchair: true,
      food: "kiwi, mango",
      other: "an extra high chair",
    });
    expect(parseNeeds(composeNeeds(all))).toEqual(all);
  });
});

describe("hasNeeds and the room each note has", () => {
  it("knows whether anything was chosen", () => {
    expect(hasNeeds({ dietary: "", accessibility: "" })).toBe(false);
    expect(hasNeeds({ dietary: "", accessibility: ACCESS_CHIP })).toBe(true);
  });
  it("leaves each note what its chips don't use of the stored limit", () => {
    expect(foodRoom({ dietary: [] }, DETAILS_MAX)).toBe(DETAILS_MAX);
    expect(foodRoom({ dietary: ["Vegan", "Nut allergy"] }, DETAILS_MAX)).toBe(
      DETAILS_MAX - "Vegan, Nut allergy".length - 2,
    );
    expect(otherRoom({ wheelchair: false }, DETAILS_MAX)).toBe(DETAILS_MAX);
    expect(otherRoom({ wheelchair: true }, DETAILS_MAX)).toBe(DETAILS_MAX - ACCESS_CHIP.length - 2);
    expect(foodRoom({ dietary: [] }, 0)).toBe(0);
  });
});
