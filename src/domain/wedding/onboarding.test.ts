import { describe, expect, it } from "vitest";
import {
  NAMES_REQUIRED,
  ONBOARDING_STEPS,
  STEP_FIELDS,
  describeCurrency,
  describeTimeZone,
  firstStepWithError,
  restrictToStep,
  stepErrors,
} from "./onboarding";
import { SUPPORTED_CURRENCIES } from "./settings";

describe("stepErrors", () => {
  it("asks for at least one name, in the screen's own words", () => {
    expect(stepErrors("names", {})).toEqual({ partnerOneName: NAMES_REQUIRED });
    expect(stepErrors("names", { partnerOneName: "  ", partnerTwoName: "" })).toEqual({
      partnerOneName: NAMES_REQUIRED,
    });
  });

  it("accepts one name, or both", () => {
    expect(stepErrors("names", { partnerOneName: "Alex" })).toEqual({});
    expect(stepErrors("names", { partnerTwoName: "Morgan" })).toEqual({});
    expect(stepErrors("names", { partnerOneName: "Alex", partnerTwoName: "Morgan" })).toEqual({});
  });

  it("reports names that are too long on the field that is too long", () => {
    const long = "x".repeat(81);
    expect(Object.keys(stepErrors("names", { partnerOneName: long }))).toEqual(["partnerOneName"]);
  });

  it("lets a screen move on while later screens are still blank", () => {
    expect(stepErrors("date", {})).toEqual({});
    expect(stepErrors("place", {})).toEqual({});
    expect(stepErrors("plans", {})).toEqual({});
  });

  it("flags only the fields of the screen it is checking", () => {
    const values = { targetBudget: "lots", targetGuestCount: "-4", location: "Napa" };
    expect(Object.keys(stepErrors("plans", values)).sort()).toEqual([
      "targetBudget",
      "targetGuestCount",
    ]);
    expect(stepErrors("place", values)).toEqual({});
    expect(stepErrors("date", values)).toEqual({});
  });

  it("refuses a date that is not a date, and accepts a blank one", () => {
    expect(stepErrors("date", { date: "2027-02-31" }).date).toBeDefined();
    expect(stepErrors("date", { date: "" })).toEqual({});
    expect(stepErrors("date", { date: "2027-05-22" })).toEqual({});
  });

  it("requires a real time zone and a supported currency on the last screen", () => {
    expect(stepErrors("finish", { timezone: "", baseCurrency: "USD" }).timezone).toBeDefined();
    expect(stepErrors("finish", { timezone: "Mars/Base", baseCurrency: "USD" }).timezone).toBe(
      "Choose a time zone from the list.",
    );
    expect(
      stepErrors("finish", { timezone: "America/Chicago", baseCurrency: "XXX" }).baseCurrency,
    ).toBeDefined();
    expect(stepErrors("finish", { timezone: "America/Chicago", baseCurrency: "USD" })).toEqual({});
  });
});

describe("restrictToStep and firstStepWithError", () => {
  it("renames the wedding-name error onto the first name field", () => {
    expect(
      restrictToStep("names", { name: "Add your names, or give your wedding a name." }),
    ).toEqual({ partnerOneName: NAMES_REQUIRED });
  });

  it("keeps a different wedding-name error as it is", () => {
    expect(
      restrictToStep("names", {
        name: "Your names together are too long for a wedding name. Add a shorter one.",
      }),
    ).toEqual({
      partnerOneName: "Your names together are too long for a wedding name. Add a shorter one.",
    });
  });

  it("drops errors that belong to other screens", () => {
    expect(restrictToStep("date", { date: "bad", location: "bad" })).toEqual({ date: "bad" });
  });

  it("sends a refused create to the earliest screen with an error", () => {
    expect(firstStepWithError({ targetBudget: "x", date: "y" })).toBe("date");
    expect(firstStepWithError({ timezone: "x" })).toBe("finish");
    expect(firstStepWithError({ name: "x" })).toBe("names");
    expect(firstStepWithError({})).toBeNull();
  });

  it("covers every settings field a screen can own exactly once", () => {
    const owned = ONBOARDING_STEPS.flatMap((s) => [...STEP_FIELDS[s]]);
    expect(new Set(owned).size).toBe(owned.length);
  });
});

describe("describeTimeZone", () => {
  const winter = new Date("2027-01-15T12:00:00Z");
  const summer = new Date("2027-07-15T12:00:00Z");

  it("names a zone by its generic name, the same in winter and summer", () => {
    expect(describeTimeZone("America/Los_Angeles", winter)).toBe("Pacific Time");
    expect(describeTimeZone("America/Los_Angeles", summer)).toBe("Pacific Time");
    expect(describeTimeZone("America/New_York", summer)).toBe("Eastern Time");
  });

  it("never shows a raw GMT offset or the identifier for a valid zone", () => {
    for (const zone of ["Asia/Kolkata", "Pacific/Auckland", "Europe/Paris", "UTC"]) {
      const name = describeTimeZone(zone, winter);
      expect(name).not.toMatch(/^GMT[+-]/);
      expect(name).not.toContain("_");
      expect(name.length).toBeGreaterThan(0);
    }
  });

  it("returns an unknown zone unchanged so the caller can show it was not understood", () => {
    expect(describeTimeZone("Mars/Base")).toBe("Mars/Base");
  });
});

describe("describeCurrency", () => {
  it("names every supported currency in words", () => {
    for (const code of SUPPORTED_CURRENCIES) {
      expect(describeCurrency(code)).not.toBe(code);
    }
    expect(describeCurrency("USD")).toBe("US dollars");
  });

  it("returns an unnamed code as it is", () => {
    expect(describeCurrency("XYZ")).toBe("XYZ");
  });
});
