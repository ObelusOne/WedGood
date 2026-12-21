import { describe, expect, it } from "vitest";
import { guestLimit } from "./capacity";

describe("guestLimit", () => {
  it("uses the lower figure when both are known", () => {
    expect(guestLimit({ seatedCapacity: 150, maxGuests: 200 })).toEqual({
      limit: 150,
      source: "seated",
      conflict: false,
    });
    expect(guestLimit({ seatedCapacity: 1400, maxGuests: 36 })).toEqual({
      limit: 36,
      source: "max",
      conflict: true,
    });
  });

  it("equal figures agree and come from the seats", () => {
    expect(guestLimit({ seatedCapacity: 120, maxGuests: 120 })).toEqual({
      limit: 120,
      source: "seated",
      conflict: false,
    });
  });

  it("uses whichever figure is known and never guesses", () => {
    expect(guestLimit({ seatedCapacity: 90, maxGuests: null })).toMatchObject({
      limit: 90,
      source: "seated",
    });
    expect(guestLimit({ seatedCapacity: null, maxGuests: 80 })).toMatchObject({
      limit: 80,
      source: "max",
    });
    expect(guestLimit({ seatedCapacity: null })).toEqual({
      limit: null,
      source: null,
      conflict: false,
    });
  });
});
