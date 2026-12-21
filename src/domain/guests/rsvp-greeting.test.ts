import { describe, expect, it } from "vitest";
import { firstNameOf, greetingNames, welcomeLine } from "./rsvp-greeting";

const p = (name: string, extra: { isPlusOne?: boolean; personKey?: string } = {}) => ({
  name,
  ...extra,
});

describe("firstNameOf", () => {
  it("takes the first word, skipping a title", () => {
    expect(firstNameOf("Ada Lovelace")).toBe("Ada");
    expect(firstNameOf("Dr. Ada Lovelace")).toBe("Ada");
    expect(firstNameOf("Mrs Ada Lovelace")).toBe("Ada");
    expect(firstNameOf("Cher")).toBe("Cher");
    expect(firstNameOf("  Bo   Peep ")).toBe("Bo");
  });
  it("keeps a lone title rather than returning nothing", () => {
    expect(firstNameOf("Dr.")).toBe("Dr.");
  });
});

describe("greetingNames", () => {
  it("joins first names like a sentence", () => {
    expect(greetingNames([p("Ada Lovelace")])).toBe("Ada");
    expect(greetingNames([p("Ada Lovelace"), p("Bo Peep")])).toBe("Ada and Bo");
    expect(greetingNames([p("Ada L"), p("Bo P"), p("Cy Q")])).toBe("Ada, Bo and Cy");
  });
  it("leaves out guests the household added, and counts a person once across events", () => {
    expect(
      greetingNames([
        p("Ada L", { personKey: "a" }),
        p("Ada L", { personKey: "a" }),
        p("Guest Plus", { isPlusOne: true }),
        p("Bo P", { personKey: "b" }),
      ]),
    ).toBe("Ada and Bo");
  });
  it("tells two people with the same first name apart by their full names", () => {
    expect(greetingNames([p("Sam Lee"), p("Sam Park"), p("Ada L")])).toBe(
      "Sam Lee, Sam Park and Ada",
    );
  });
  it("names the first four and counts the rest", () => {
    const five = ["A", "B", "C", "D", "E"].map((n) => p(`${n}ve X`));
    expect(greetingNames(five)).toBe("Ave, Bve, Cve, Dve and 1 other");
    expect(greetingNames([...five, p("Fve X")])).toBe("Ave, Bve, Cve, Dve and 2 others");
  });
  it("is null when no usable name remains", () => {
    expect(greetingNames([])).toBeNull();
    expect(greetingNames([p("Guest", { isPlusOne: true })])).toBeNull();
    expect(greetingNames([p("   ")])).toBeNull();
  });
});

describe("welcomeLine", () => {
  it("falls back to the household's name", () => {
    expect(welcomeLine([p("Ada Lovelace"), p("Bo Peep")], "The Examples")).toBe(
      "Welcome, Ada and Bo",
    );
    expect(welcomeLine([], "The Examples")).toBe("Welcome, The Examples");
  });
});
