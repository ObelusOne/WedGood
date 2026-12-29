import { describe, expect, it } from "vitest";
import { EXAMPLE_ROW_WARNING, sampleSheetRows } from "@/domain/imports/guide";
import { parseCsv, toCsv } from "./csv";
import {
  GUEST_LIMITS,
  GUEST_SAMPLE_SHEET,
  IMPORT_FIELD_LABELS,
  IMPORT_FIELDS,
  PRIVATE_IMPORT_FIELDS,
  guestImportGuide,
  buildPreview,
  guessMapping,
  mapsPrivateFields,
  nameKey,
  normalizeAgeGroup,
  normalizePriority,
  planImportHouseholds,
  rowsToCommit,
  splitTags,
  toGuestPayload,
  validateGuest,
  validateMapping,
} from "./import";

describe("validateGuest", () => {
  it("normalizes a full record", () => {
    const r = validateGuest({
      fullName: "  Ada   Lovelace ",
      email: " ADA@Example.Test ",
      phone: "+1 (555) 010-2000",
      household: " The  Lovelaces ",
      tags: "Family; college, family",
      ageGroup: "Adult",
      dietary: "Vegetarian\r\nno nuts",
      accessibility: "",
    });
    expect(r).toEqual({
      ok: true,
      guest: {
        fullName: "Ada Lovelace",
        email: "ada@example.test",
        phone: "+1 (555) 010-2000",
        household: "The Lovelaces",
        tags: ["Family", "college"],
        ageGroup: "adult",
        priority: null,
        dietary: "Vegetarian\nno nuts",
        accessibility: null,
        notes: null,
      },
    });
  });
  it("builds a name from first and last", () => {
    const r = validateGuest({ firstName: "Ben", lastName: "Ng" });
    expect(r.ok && r.guest.fullName).toBe("Ben Ng");
  });
  it("reports each problem separately and keeps no partial guest", () => {
    const r = validateGuest({
      email: "nope",
      phone: "12",
      tags: "x".repeat(31),
      ageGroup: "teen",
      priority: "urgent",
      dietary: "x".repeat(GUEST_LIMITS.privateText + 1),
      notes: "x".repeat(GUEST_LIMITS.privateText + 1),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual(
        ["ageGroup", "dietary", "email", "fullName", "notes", "phone", "priority", "tags"].sort(),
      );
    }
  });
  it("strips control characters", () => {
    const r = validateGuest({ fullName: "Ada\u0007 L\u0000ovelace" });
    expect(r.ok && r.guest.fullName).toBe("Ada Lovelace");
  });
  it("keeps formula-looking text verbatim (neutralized on export, escaped on render)", () => {
    const r = validateGuest({ fullName: "=1+1" });
    expect(r.ok && r.guest.fullName).toBe("=1+1");
  });
});

describe("helpers", () => {
  it("age group synonyms", () => {
    expect(normalizeAgeGroup("Kids")).toBe("child");
    expect(normalizeAgeGroup("")).toBeNull();
    expect(normalizeAgeGroup("elder")).toBe("invalid");
    expect(normalizeAgeGroup("teen")).toBe("invalid");
  });
  it("an age in years becomes adult or child, and only that is kept", () => {
    expect(normalizeAgeGroup("0")).toBe("child");
    expect(normalizeAgeGroup("17")).toBe("child");
    expect(normalizeAgeGroup("18")).toBe("adult");
    expect(normalizeAgeGroup(" 64 ")).toBe("adult");
    expect(normalizeAgeGroup("121")).toBe("invalid");
    expect(normalizeAgeGroup("-3")).toBe("invalid");
    expect(normalizeAgeGroup("7.5")).toBe("invalid");
    expect(normalizeAgeGroup("Infant")).toBe("child");
    const r = validateGuest({ fullName: "Kit", ageGroup: "6" });
    expect(r.ok && r.guest.ageGroup).toBe("child");
    expect(r.ok && toGuestPayload(r.guest)).not.toHaveProperty("age");
  });
  it("priority accepts the tiers' names and common synonyms; blank is not set", () => {
    expect(normalizePriority("Must invite")).toBe("must");
    expect(normalizePriority("A")).toBe("must");
    expect(normalizePriority("would like")).toBe("want");
    expect(normalizePriority("2")).toBe("want");
    expect(normalizePriority("If there\u2019s room")).toBe("maybe");
    expect(normalizePriority("if there's room")).toBe("maybe");
    expect(normalizePriority("Low")).toBe("maybe");
    expect(normalizePriority("")).toBeNull();
    expect(normalizePriority("asap")).toBe("invalid");
  });
  it("sends priority only when set, and notes with the other private details", () => {
    const set = validateGuest({
      fullName: "Ada",
      priority: "must",
      notes: " Sits near  the door ",
    });
    expect(set.ok && toGuestPayload(set.guest)).toMatchObject({
      priority: "must",
      notes: "Sits near the door",
    });
    const unset = validateGuest({ fullName: "Ben" });
    expect(unset.ok && toGuestPayload(unset.guest)).not.toHaveProperty("priority");
    expect(unset.ok && toGuestPayload(unset.guest)).toMatchObject({ notes: null });
  });
  it("splitTags dedupes ignoring case", () => {
    expect(splitTags("a, A ;b|")).toEqual(["a", "b"]);
  });
  it("nameKey ignores case, spacing and accents", () => {
    expect(nameKey("  José   Núñez")).toBe(nameKey("jose nunez"));
  });
});

describe("mapping", () => {
  it("guesses from common headers, once per column", () => {
    expect(guessMapping(["First Name", "Last Name", "E-mail", "Mobile", "Party", "Side"])).toEqual({
      firstName: 0,
      lastName: 1,
      email: 2,
      phone: 3,
      household: 4,
      side: 5,
    });
    expect(guessMapping(["Name", "Email"])).toEqual({ fullName: 0, email: 1 });
    expect(
      guessMapping([
        "Name",
        "Household",
        "Age",
        "Priority",
        "Side",
        "Email",
        "Phone",
        "Tags",
        "Dietary/allergies",
        "Accessibility needs",
        "Private notes",
      ]),
    ).toEqual({
      fullName: 0,
      household: 1,
      ageGroup: 2,
      priority: 3,
      side: 4,
      email: 5,
      phone: 6,
      tags: 7,
      dietary: 8,
      accessibility: 9,
      notes: 10,
    });
  });
  it("notes are private like dietary and access needs", () => {
    expect(mapsPrivateFields({ fullName: 0, notes: 1 })).toBe(true);
    expect(mapsPrivateFields({ fullName: 0, dietary: 1 })).toBe(true);
    expect(mapsPrivateFields({ fullName: 0, priority: 1, side: 2 })).toBe(false);
  });
  it("requires a name column and unique, in-range columns", () => {
    expect(validateMapping({ email: 0 }, 2).ok).toBe(false);
    expect(validateMapping({ fullName: 0, email: 0 }, 2).ok).toBe(false);
    expect(validateMapping({ fullName: 5 }, 2).ok).toBe(false);
    expect(validateMapping({ firstName: 0 }, 2).ok).toBe(true);
  });
});

describe("buildPreview", () => {
  const mapping = { fullName: 0, email: 1 };
  it("separates ready, duplicate and invalid rows with file line numbers", () => {
    const p = buildPreview(
      [
        ["Ada Lovelace", "ada@example.test"],
        ["", "x@example.test"],
        ["Ada Lovelace", ""],
        ["Someone", "ada@example.test"],
        ["Existing Person", ""],
        ["Ben", "ben@example.test"],
      ],
      mapping,
      [{ fullName: "existing  person", email: null }],
    );
    expect(p.rows.map((r) => [r.line, r.status])).toEqual([
      [2, "ready"],
      [3, "invalid"],
      [4, "duplicate"],
      [5, "duplicate"],
      [6, "duplicate"],
      [7, "ready"],
    ]);
    expect(p.counts).toEqual({ ready: 2, duplicate: 3, invalid: 1 });
    expect(p.rows[2]?.duplicateOf).toBe("row 2");
    expect(p.rows[4]?.duplicateOf).toBe("a guest already on your list");
  });
  it("two people with the same name are not merged, only flagged", () => {
    const p = buildPreview(
      [
        ["Sam Lee", ""],
        ["Sam Lee", ""],
      ],
      { fullName: 0 },
      [],
    );
    expect(rowsToCommit(p, false)).toHaveLength(1);
    expect(rowsToCommit(p, true)).toHaveLength(2);
  });
  it("never commits invalid rows", () => {
    const p = buildPreview(
      [
        ["", ""],
        ["Ok", ""],
      ],
      { fullName: 0 },
      [],
    );
    expect(rowsToCommit(p, true).map((g) => g.fullName)).toEqual(["Ok"]);
  });
});

describe("planImportHouseholds", () => {
  it("joins existing households ignoring case and creates the rest once", () => {
    const plan = planImportHouseholds(
      ["the examples", "Rivera family", null, "RIVERA FAMILY", "The Examples", null],
      ["The Examples", "Chen household"],
    );
    expect(plan).toEqual({
      joining: [{ name: "The Examples", people: 2 }],
      creating: [{ name: "Rivera family", people: 2 }],
      withoutHousehold: 2,
    });
  });

  it("nothing to import plans nothing", () => {
    expect(planImportHouseholds([], ["The Examples"])).toEqual({
      joining: [],
      creating: [],
      withoutHousehold: 0,
    });
  });
});

describe("side column (ADR-077)", () => {
  const sides = [
    { id: "side-ada", name: "Ada" },
    { id: "side-both", name: "Both" },
  ];
  const mapping = { fullName: 0, side: 1, tags: 2 };
  it("matches a side by name, else keeps the value as a tag, never inventing a side", () => {
    const p = buildPreview(
      [
        ["One", " ada ", ""],
        ["Two", "Cousins", "Family"],
        ["Three", "", ""],
        ["Four", "family", "Family"],
      ],
      mapping,
      [],
      sides,
    );
    expect(p.rows.map((r) => r.status)).toEqual(["ready", "ready", "ready", "ready"]);
    expect(p.rows[0]?.guest).toMatchObject({ sideId: "side-ada", tags: [] });
    expect(p.rows[1]?.guest).toMatchObject({ tags: ["Family", "Cousins"] });
    expect(p.rows[1]?.guest?.sideId).toBeUndefined();
    expect(p.rows[2]?.guest?.sideId).toBeUndefined();
    // Already a tag: not added twice.
    expect(p.rows[3]?.guest?.tags).toEqual(["Family"]);
    expect(toGuestPayload(p.rows[0]!.guest!)).toMatchObject({ side_id: "side-ada" });
    expect(toGuestPayload(p.rows[1]!.guest!)).not.toHaveProperty("side_id");
  });
  it("marks the row to fix when an unmatched side cannot be kept as a tag", () => {
    const full = Array.from({ length: 10 }, (_, i) => `t${i}`).join(";");
    const p = buildPreview(
      [
        ["Long", "x".repeat(31), ""],
        ["Full", "Cousins", full],
      ],
      mapping,
      [],
      sides,
    );
    expect(p.rows.map((r) => r.status)).toEqual(["invalid", "invalid"]);
    expect(p.rows[1]?.errors.side).toMatch(/already has 10 tags/);
  });
});

describe("sample sheet and field guide (ADR-079)", () => {
  it("reads back with every column matched and every example ready, marked as an example", () => {
    const parsed = parseCsv(toCsv(sampleSheetRows(GUEST_SAMPLE_SHEET, IMPORT_FIELD_LABELS)));
    if (!parsed.ok) throw new Error(parsed.error);
    const mapping = guessMapping(parsed.headers);
    expect(Object.keys(mapping).sort()).toEqual([...GUEST_SAMPLE_SHEET.columns].sort());
    expect(validateMapping(mapping, parsed.headers.length)).toEqual({ ok: true });
    const preview = buildPreview(parsed.rows, mapping, []);
    expect(preview.counts).toEqual({
      ready: GUEST_SAMPLE_SHEET.rows.length,
      duplicate: 0,
      invalid: 0,
    });
    expect(preview.rows.every((r) => r.warnings.includes(EXAMPLE_ROW_WARNING))).toBe(true);
    // The examples show what each column turns into.
    expect(preview.rows[2]?.guest).toMatchObject({ ageGroup: "child", priority: "must" });
    expect(preview.rows[4]?.guest?.priority).toBe("maybe");
  });

  it("describes every importable field once, with private ones marked", () => {
    const guide = guestImportGuide(["Alex's side", "Sam's side", "Both"]);
    expect(guide.map((g) => g.field).sort()).toEqual([...IMPORT_FIELDS].sort());
    expect(guide.filter((g) => g.private).map((g) => g.field)).toEqual([...PRIVATE_IMPORT_FIELDS]);
    expect(guide.find((g) => g.field === "side")?.accepts).toContain(
      "Alex's side, Sam's side, Both",
    );
    // Every example value in the guide is one the import accepts.
    for (const g of guide) {
      for (const example of g.examples) {
        const raw = g.field === "side" ? {} : { [g.field]: example };
        const named = g.field === "fullName" || g.field === "firstName" || g.field === "lastName";
        const result = validateGuest({ ...(named ? {} : { fullName: "Someone" }), ...raw });
        expect(result.ok, `${g.field}: ${example}`).toBe(true);
      }
    }
  });

  it("does not warn about a real guest", () => {
    const preview = buildPreview([["Ada Lovelace"]], { fullName: 0 }, []);
    expect(preview.rows[0]?.warnings).toEqual([]);
  });
});
