import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/domain/guests/csv";
import {
  EXAMPLE_PREFIX,
  guideGroups,
  guideLabels,
  isExampleValue,
  sampleSheetRows,
  type ImportFieldGuide,
} from "./guide";
import {
  columnSamples,
  FIX_LIST_HEADING,
  fixListFileName,
  fixListSheet,
  importTally,
  isImported,
  leftOutPhrase,
  type ImportRowView,
} from "./review";

type F = "name" | "email" | "notes";
const guide: ImportFieldGuide<F>[] = [
  {
    field: "name",
    label: "Name",
    group: "Basics",
    required: "Required",
    description: "d",
    accepts: "a",
    examples: ["Ada"],
  },
  {
    field: "email",
    label: "Email",
    group: "Contact",
    description: "d",
    accepts: "a",
    examples: [],
  },
  { field: "notes", label: "Notes", group: "Basics", description: "d", accepts: "a", examples: [] },
];

const row = (
  line: number,
  status: ImportRowView<F>["status"],
  errors: ImportRowView<F>["errors"] = {},
) => ({
  line,
  status,
  name: `Row ${line}`,
  summary: "",
  errors,
  warnings: [],
  duplicateOf: null,
});

describe("field guide and sample sheet", () => {
  it("groups fields in order of first appearance and keeps their order", () => {
    expect(guideGroups(guide).map((g) => [g.label, g.fields.map((f) => f.field)])).toEqual([
      ["Basics", ["name", "notes"]],
      ["Contact", ["email"]],
    ]);
    expect(guideLabels(guide)).toEqual({ name: "Name", email: "Email", notes: "Notes" });
  });

  it("builds a header row from labels and fills missing cells with blanks", () => {
    const rows = sampleSheetRows(
      { fileName: "x.csv", columns: ["name", "email"], rows: [{ name: "Example: Ada" }] },
      guideLabels(guide),
    );
    expect(rows).toEqual([
      ["Name", "Email"],
      ["Example: Ada", ""],
    ]);
  });

  it("spots example values, ignoring leading spaces", () => {
    expect(isExampleValue(`${EXAMPLE_PREFIX} Ada`)).toBe(true);
    expect(isExampleValue("  Example: Ada")).toBe(true);
    expect(isExampleValue("An example")).toBe(false);
    expect(isExampleValue(null)).toBe(false);
  });
});

describe("review tally", () => {
  it("counts duplicates only when included", () => {
    const counts = { ready: 3, duplicate: 2, invalid: 1 };
    expect(importTally(counts, false)).toEqual({
      total: 6,
      toImport: 3,
      invalid: 1,
      duplicatesLeftOut: 2,
    });
    expect(importTally(counts, true)).toEqual({
      total: 6,
      toImport: 5,
      invalid: 1,
      duplicatesLeftOut: 0,
    });
    expect(isImported("duplicate", false)).toBe(false);
    expect(isImported("duplicate", true)).toBe(true);
    expect(isImported("invalid", true)).toBe(false);
  });

  it("says what is left out, with singular and plural", () => {
    expect(leftOutPhrase(importTally({ ready: 1, duplicate: 1, invalid: 1 }, false))).toBe(
      "1 row that needs fixing and 1 possible duplicate",
    );
    expect(leftOutPhrase(importTally({ ready: 1, duplicate: 2, invalid: 0 }, false))).toBe(
      "2 possible duplicates",
    );
    expect(leftOutPhrase(importTally({ ready: 1, duplicate: 2, invalid: 0 }, true))).toBeNull();
  });

  it("samples the first non-blank value of each column, on one line and shortened", () => {
    const long = "x".repeat(80);
    expect(
      columnSamples(
        ["A", "B", "C"],
        [
          ["", "  two\nlines ", ""],
          ["a", long, ""],
        ],
      ),
    ).toEqual(["a", "two lines", ""]);
    expect(columnSamples(["A"], [[long]])[0]).toHaveLength(58);
  });
});

describe("fix list", () => {
  it("lists only rows that need fixing, with what to fix first and the cells as they were", () => {
    const csv = "Name,Email\nAda,ada@example.com\n,bad\nCleo,also bad\n";
    const parsed = parseCsv(csv, "rows");
    if (!parsed.ok) throw new Error(parsed.error);
    const review = [
      row(2, "ready"),
      row(3, "invalid", { name: "Add a name.", email: "That email address doesn't look right." }),
      row(4, "invalid", { email: "That email address doesn't look right." }),
    ];
    expect(fixListSheet(parsed.headers, parsed.rows, review, guideLabels(guide))).toEqual([
      [FIX_LIST_HEADING, "Name", "Email"],
      ["Name: Add a name. Email: That email address doesn't look right.", "", "bad"],
      ["Email: That email address doesn't look right.", "Cleo", "also bad"],
    ]);
  });

  it("keeps formulas inert when written out", () => {
    const sheet = fixListSheet(
      ["Name"],
      [['=HYPERLINK("x")']],
      [row(2, "invalid", { name: "Too long." })],
      guideLabels(guide),
    );
    expect(toCsv(sheet)).toContain(`'=HYPERLINK`);
  });

  it("names the file after the source", () => {
    expect(fixListFileName("Guest List (final).csv", "guests")).toBe("guest-list-final-to-fix.csv");
    expect(fixListFileName("Pasted rows", "guests")).toBe("pasted-rows-to-fix.csv");
    expect(fixListFileName("???.csv", "guests")).toBe("guests-to-fix.csv");
  });
});
