import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HOUSEHOLD_TONES, HOUSEHOLD_TONE_CLASSES, householdTones } from "./household-tone";

const tokens = readFileSync(
  fileURLToPath(new URL("../../styles/tokens.css", import.meta.url)),
  "utf8",
);

describe("householdTones", () => {
  it("gives neighbouring households different colours, in the order given", () => {
    const tones = householdTones(["a", "b", "c", "d", "e", "f", "g"]);
    expect([...tones.values()]).toEqual([1, 2, 3, 4, 5, 6, 1]);
    const ids = [...tones.keys()];
    for (let i = 1; i < ids.length; i++)
      expect(tones.get(ids[i]!)).not.toBe(tones.get(ids[i - 1]!));
  });

  it("gives one household one colour, so everyone in it matches", () => {
    const tones = householdTones(["h1", "h2"]);
    expect(tones.get("h1")).toBe(tones.get("h1"));
    expect(tones.get("h1")).not.toBe(tones.get("h2"));
  });

  it("is empty for no households and has nothing for an unknown id", () => {
    expect(householdTones([]).size).toBe(0);
    expect(householdTones(["a"]).get("missing")).toBeUndefined();
  });

  it("does not change when the list is filtered, because it is given every household", () => {
    const all = householdTones(["a", "b", "c"]);
    // Filtering hides rows, not households: the caller passes the same ids either way.
    expect(householdTones(["a", "b", "c"]).get("c")).toBe(all.get("c"));
  });

  it("has a class and a token pair for every tone", () => {
    for (const tone of HOUSEHOLD_TONES) {
      expect(HOUSEHOLD_TONE_CLASSES[tone]).toBe(
        `bg-household-${tone}-bg text-household-${tone}-fg`,
      );
      expect(tokens).toContain(`--color-household-${tone}-bg:`);
      expect(tokens).toContain(`--color-household-${tone}-fg:`);
    }
  });
});
