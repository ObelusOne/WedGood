import { describe, expect, it } from "vitest";
import {
  clockLabel,
  confirmationTone,
  coupleTitle,
  mapsUrl,
  parseGuestTitle,
  placeLine,
} from "./guest-event";

describe("clockLabel", () => {
  it("reads a 24-hour time on a 12-hour clock", () => {
    expect(clockLabel("18:00")).toBe("6:00 pm");
    expect(clockLabel("00:05")).toBe("12:05 am");
    expect(clockLabel("12:30")).toBe("12:30 pm");
    expect(clockLabel("09:45")).toBe("9:45 am");
  });
  it("shows nothing for a missing or malformed time", () => {
    for (const v of [null, undefined, "", "6pm", "24:00", "18:60", "18:00:00"]) {
      expect(clockLabel(v)).toBeNull();
    }
  });
});

describe("place", () => {
  it("is one line with the address when there is one", () => {
    expect(placeLine({ name: "Garden House", address: "12 Elm Street, Bath" })).toBe(
      "Garden House, 12 Elm Street, Bath",
    );
    expect(placeLine({ name: "Garden House", address: null })).toBe("Garden House");
    expect(placeLine(null)).toBeNull();
  });
  it("links to a Maps search with only the place in it", () => {
    const url = mapsUrl({ name: "Garden & Co", address: "12 Elm Street" });
    expect(url).toBe(
      "https://www.google.com/maps/search/?api=1&query=Garden%20%26%20Co%2C%2012%20Elm%20Street",
    );
    expect(mapsUrl(null)).toBeNull();
  });
});

describe("coupleTitle", () => {
  it("uses both names, otherwise the wedding's own name", () => {
    expect(coupleTitle("Summer 2027", "Ada", "Bo")).toBe("Ada & Bo");
    expect(coupleTitle("Summer 2027", " Ada ", " ")).toBe("Summer 2027");
    expect(coupleTitle("Summer 2027", null, "Bo")).toBe("Summer 2027");
  });
});

describe("confirmationTone", () => {
  it("is warm for anyone coming, kind for a decline and plain otherwise", () => {
    expect(confirmationTone(["declined", "accepted"])).toBe("coming");
    expect(confirmationTone(["declined", "pending"])).toBe("declined");
    expect(confirmationTone(["pending"])).toBe("thanks");
    expect(confirmationTone([])).toBe("thanks");
  });
});

describe("parseGuestTitle", () => {
  it("tidies spaces, and blank means follow the default", () => {
    expect(parseGuestTitle("  Ada   &  Bo ")).toEqual({ ok: true, value: "Ada & Bo" });
    expect(parseGuestTitle("   ")).toEqual({ ok: true, value: null });
    expect(parseGuestTitle(null)).toEqual({ ok: true, value: null });
  });
  it("refuses more than 80 characters", () => {
    expect(parseGuestTitle("a".repeat(80)).ok).toBe(true);
    expect(parseGuestTitle("a".repeat(81))).toEqual({
      ok: false,
      message: "Use 80 characters or fewer.",
    });
  });
});
