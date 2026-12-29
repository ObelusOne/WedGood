import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/domain/guests/csv";
import { FIX_LIST_HEADING } from "@/domain/imports/review";
import {
  CANDIDATE_IMPORT_FIELDS,
  buildCandidatePreview,
  candidateImportGuide,
  candidateImportTemplate,
  candidateRowsToCommit,
  countByKind,
  guessCandidateMapping,
  hasPhotoSource,
  importPhotoSources,
  kindCountText,
  parseCandidateType,
  parseImportAvailability,
  parsePriceBasis,
  TEMPLATE_COLUMNS,
  toCandidateImportPayload,
  validateCandidateMapping,
  websiteKey,
  type CandidateColumnMapping,
  type CandidateImportOptions,
  type ExistingCandidate,
} from "./import";

const NONE: CandidateImportOptions = { defaultType: null, keepInNotes: [] };

function preview(
  csv: string,
  opts: Partial<CandidateImportOptions> & { mapping?: CandidateColumnMapping } = {},
  existing: ExistingCandidate[] = [],
) {
  const parsed = parseCsv(csv, "rows");
  if (!parsed.ok) throw new Error(parsed.error);
  const guess = guessCandidateMapping(parsed.headers, parsed.rows);
  const options = {
    defaultType: opts.defaultType ?? null,
    keepInNotes: opts.keepInNotes ?? guess.keepInNotes,
  };
  const mapping = opts.mapping ?? guess.mapping;
  return {
    mapping,
    options,
    valid: validateCandidateMapping(mapping, options, parsed.headers.length),
    result: buildCandidatePreview(parsed.rows, parsed.headers, mapping, options, existing, "USD"),
  };
}

describe("the template", () => {
  it("reads back with every column matched and every example ready", () => {
    const csv = toCsv(candidateImportTemplate());
    const { mapping, options, valid, result } = preview(csv);
    expect(valid).toEqual({ ok: true });
    expect(Object.keys(mapping).sort()).toEqual([...TEMPLATE_COLUMNS].sort());
    expect(options.keepInNotes).toEqual([]);
    expect(result.counts).toEqual({ ready: 6, duplicate: 0, invalid: 0 });
    expect(countByKind(result.rows)).toEqual({ venues: 2, vendors: 4 });
    // Example rows say so, in case they are left in.
    expect(result.rows.every((r) => r.warnings.some((w) => w.includes("example row")))).toBe(true);
  });

  it("stores what the examples show: price basis, place codes, contact website", () => {
    const { result } = preview(toCsv(candidateImportTemplate()));
    const barn = result.rows[0]!;
    expect(barn.input).toMatchObject({
      category: "venue",
      priceMinor: 1850000,
      priceBasis: "total",
      seatedCapacity: 180,
      maxGuests: 200,
      availability: "available",
      contactWebsite: "https://willowcreekbarn.example/",
    });
    expect(barn.place.fields).toMatchObject({
      countryCode: "US",
      subdivisionCode: "US-CA",
      locality: "Healdsburg",
    });
    const caterer = result.rows[5]!;
    expect(caterer.place.fields).toMatchObject({ countryCode: "IT", subdivisionCode: "IT-52" });
    expect(caterer.input?.priceBasis).toBe("per_guest");
  });
});

describe("reading spreadsheet words", () => {
  it("knows types by category, label and common words", () => {
    expect(parseCandidateType("Venue")).toBe("venue");
    expect(parseCandidateType("DJ")).toBe("music");
    expect(parseCandidateType("Music (DJ or band)")).toBe("music");
    expect(parseCandidateType("hair & makeup")).toBe("beauty");
    expect(parseCandidateType("Flowers")).toBe("florist");
    expect(parseCandidateType("Cake or bakery")).toBe("bakery");
    expect(parseCandidateType("  ")).toBeNull();
    expect(parseCandidateType("Juggler")).toBe("invalid");
  });

  it("reads price bases and availability", () => {
    expect(parsePriceBasis("Per person")).toBe("per_guest");
    expect(parsePriceBasis("pp")).toBe("per_guest");
    expect(parsePriceBasis("Whole event")).toBe("total");
    expect(parsePriceBasis("")).toBe("");
    expect(parsePriceBasis("monthly")).toBe("invalid");
    expect(parseImportAvailability("Not available")).toBe("unavailable");
    expect(parseImportAvailability("limited availability")).toBe("limited");
    expect(parseImportAvailability("")).toBe("");
    expect(parseImportAvailability("maybe")).toBe("invalid");
  });

  it("compares websites by host without www", () => {
    expect(websiteKey("https://www.Example.com/about")).toBe("example.com");
    expect(websiteKey("example.com")).toBe("example.com");
    expect(websiteKey("not a link")).toBeNull();
  });
});

describe("mapping", () => {
  it("matches common headers and keeps leftover columns in notes", () => {
    const { mapping, options } = preview(
      "Business Name,Category,E-mail,Phone,Instagram,Empty\nA,Venue,a@b.co,555 0100,@a,\n",
    );
    expect(mapping).toEqual({ name: 0, type: 1, generalEmail: 2 });
    expect(options.keepInNotes).toEqual([3, 4]);
  });

  it("needs a name column and a type from a column or for every row", () => {
    expect(validateCandidateMapping({ type: 0 }, NONE, 2)).toEqual({
      ok: false,
      error: "Choose which column holds the name.",
    });
    expect(validateCandidateMapping({ name: 0 }, NONE, 2).ok).toBe(false);
    expect(validateCandidateMapping({ name: 0 }, { ...NONE, defaultType: "florist" }, 2)).toEqual({
      ok: true,
    });
  });

  it("refuses a column used twice or one that isn't there", () => {
    expect(
      validateCandidateMapping({ name: 0, notes: 0 }, { ...NONE, defaultType: "venue" }, 2).ok,
    ).toBe(false);
    expect(
      validateCandidateMapping({ name: 0 }, { defaultType: "venue", keepInNotes: [0] }, 2).ok,
    ).toBe(false);
    expect(validateCandidateMapping({ name: 5 }, { ...NONE, defaultType: "venue" }, 2).ok).toBe(
      false,
    );
  });
});

describe("rows", () => {
  it("uses the type for every row when the file has no type column", () => {
    const { result } = preview("Name,Email\nPetal Co,hi@petal.co\n", { defaultType: "florist" });
    expect(result.rows[0]).toMatchObject({ status: "ready", category: "florist" });
  });

  it("fills blank types from the default and flags unknown ones", () => {
    const { result } = preview("Name,Type\nA,\nB,Juggler\nC,\n", { defaultType: "venue" });
    expect(result.rows.map((r) => r.status)).toEqual(["ready", "invalid", "ready"]);
    expect(result.rows[1]!.errors.type).toContain("Juggler");
    const none = preview("Name,Type\nA,\n").result;
    expect(none.rows[0]!.errors.type).toBe("Say what this is, like Venue or Photographer.");
  });

  it("never treats a price without its basis as a total", () => {
    const { result } = preview("Name,Type,Price\nHall,Venue,9000\n");
    expect(result.rows[0]!.status).toBe("invalid");
    expect(result.rows[0]!.errors.priceBasis).toBe(
      "Add whether the price is for the whole event or per guest.",
    );
  });

  it("keeps unknowns blank rather than zero", () => {
    const { result } = preview("Name,Type,Price,Seated capacity\nHall,Venue,,\n");
    expect(result.rows[0]!.input).toMatchObject({
      priceMinor: null,
      priceBasis: null,
      seatedCapacity: null,
    });
    const payload = toCandidateImportPayload(result.rows[0]!);
    expect(payload).toEqual({ kind: "venue", category: "venue", name: "Hall" });
  });

  it("leaves venue-only details off a vendor and says so", () => {
    const { result } = preview("Name,Type,Seated capacity\nLens Co,Photographer,100\n");
    const row = result.rows[0]!;
    expect(row.status).toBe("ready");
    expect(row.input?.seatedCapacity).toBeNull();
    expect(row.warnings).toContain("Seated capacity is for venues only, so it was left out.");
  });

  it("reports bad values against the column people fill in", () => {
    const { result } = preview(
      "Name,Type,Email,Website,Seated capacity,Availability\nHall,Venue,nope,http://,ten,soon\n",
    );
    expect(result.rows[0]!.errors).toMatchObject({
      generalEmail: expect.any(String),
      website: expect.any(String),
      seatedCapacity: expect.any(String),
      availability: expect.any(String),
    });
  });

  it("adds extra columns to notes, and says when that makes them too long", () => {
    const { result } = preview("Name,Type,Notes,Phone\nHall,Venue,Lovely,555 0100\n");
    expect(result.rows[0]!.input?.notes).toBe("Lovely\nPhone: 555 0100");
    const long = "x".repeat(1995);
    const tooLong = preview(`Name,Type,Notes,Phone\nHall,Venue,${long},555 0100\n`).result;
    expect(tooLong.rows[0]!.errors.notes).toContain("extra columns");
  });

  it("stores spreadsheet formulas as plain text", () => {
    const { result } = preview('Name,Type\n"=HYPERLINK(""http://x"")",Venue\n');
    expect(result.rows[0]!.input?.name).toBe('=HYPERLINK("http://x")');
  });
});

describe("locations", () => {
  it("reads separate columns, with a U.S. state alone making it the U.S.", () => {
    const { result } = preview("Name,Type,City,State\nHall,Venue,Napa,CA\n");
    expect(result.rows[0]!.place).toMatchObject({
      fields: { locality: "Napa", subdivisionCode: "US-CA", countryCode: "US" },
      location: "Napa, CA, United States",
      source: "manual",
      reviewReason: null,
    });
  });

  it("asks for a country or a known state rather than guessing", () => {
    const noCountry = preview("Name,Type,State\nHall,Venue,Bavaria\n").result;
    expect(noCountry.rows[0]!.errors.subdivision).toContain("Add a country");
    const unknown = preview("Name,Type,State,Country\nHall,Venue,Narnia,US\n").result;
    expect(unknown.rows[0]!.errors.subdivision).toContain("state");
    const badCountry = preview("Name,Type,Country\nHall,Venue,Atlantis\n").result;
    expect(badCountry.rows[0]!.errors.country).toBeDefined();
  });

  it("leaves out a region for a country with no list, and says so", () => {
    const { result } = preview(
      "Name,Type,City,State,Country\nHall,Venue,Paris,Ile-de-France,France\n",
    );
    expect(result.rows[0]!.status).toBe("ready");
    expect(result.rows[0]!.place.fields).toMatchObject({
      countryCode: "FR",
      subdivisionCode: null,
    });
    expect(result.rows[0]!.warnings[0]).toContain("left out");
  });

  it("reads a one-line location, and flags one it cannot place", () => {
    const { result } = preview(
      'Name,Type,Location\nHall,Venue,"Sonoma, California"\nBarn,Venue,The old mill\n',
    );
    expect(result.rows[0]!.place).toMatchObject({
      fields: { locality: "Sonoma", subdivisionCode: "US-CA" },
      source: "location_text",
      original: "Sonoma, California",
      reviewReason: null,
    });
    expect(result.rows[1]!.place).toMatchObject({
      location: "The old mill",
      source: "location_text",
      reviewReason: "not_found",
    });
    expect(toCandidateImportPayload(result.rows[1]!)).toMatchObject({
      location: "The old mill",
      address_original: "The old mill",
      address_review_reason: "not_found",
    });
  });
});

describe("possible duplicates", () => {
  const existing: ExistingCandidate[] = [
    { kind: "venue", name: "Rosé Hall", website: null },
    { kind: "vendor", name: "Lens Co", website: "https://www.lensco.com" },
  ];

  it("matches saved records of the same kind by name or website, and earlier rows", () => {
    const { result } = preview(
      "Name,Type,Website\nrose hall,Venue,\nRose Hall,Photographer,\nLens Company,Photographer,lensco.com\nNew Barn,Venue,\nNEW BARN,Venue,\n",
      {},
      existing,
    );
    expect(result.rows.map((r) => r.status)).toEqual([
      "duplicate",
      "ready",
      "duplicate",
      "ready",
      "duplicate",
    ]);
    expect(result.rows[0]!.duplicateOf).toBe("“Rosé Hall”, already in your venues");
    expect(result.rows[2]!.duplicateOf).toBe("“Lens Co”, already in your vendors");
    expect(result.rows[4]!.duplicateOf).toBe("row 5 in this file");
    expect(result.counts).toEqual({ ready: 2, duplicate: 3, invalid: 0 });
  });

  it("commits possible duplicates only when included", () => {
    const { result } = preview("Name,Type\nRose Hall,Venue\nNew,Venue\nBad,\n", {}, existing);
    expect(candidateRowsToCommit(result, false).map((r) => r.label)).toEqual(["New"]);
    expect(candidateRowsToCommit(result, true).map((r) => r.label)).toEqual(["Rose Hall", "New"]);
  });
});

describe("counts", () => {
  it("says how many of each kind", () => {
    expect(kindCountText({ venues: 2, vendors: 1 })).toBe("2 venues and 1 vendor");
    expect(kindCountText({ venues: 0, vendors: 3 })).toBe("3 vendors");
    expect(kindCountText({ venues: 1, vendors: 0 })).toBe("1 venue");
  });
});

describe("photos", () => {
  it("has no photo column: a photo-like header is kept in notes, not matched", () => {
    const { mapping, options } = preview("Name,Type,Photo link\nA,Venue,https://a.com/x.jpg\n");
    expect(mapping).toEqual({ name: 0, type: 1 });
    expect(options.keepInNotes).toEqual([2]);
    expect(toCsv(candidateImportTemplate())).not.toMatch(/photo link/i);
  });

  it("knows which rows have a website or listing for the photo search to read", () => {
    const { result } = preview(toCsv(candidateImportTemplate()));
    expect(result.rows.map(hasPhotoSource)).toEqual([true, true, true, false, true, false]);
    const none = preview("Name,Type,Website\nA,Venue,\nB,Venue,http://intranet.corp/\n");
    expect(none.result.rows.map(hasPhotoSource)).toEqual([false, false]);
  });

  it("looks at their website, then the listing, each once", () => {
    const hrefs = (links: Parameters<typeof importPhotoSources>[0]) =>
      importPhotoSources(links).map((u) => u.href);
    expect(
      hrefs({
        contactWebsite: "https://barn.com/",
        sourceUrl: "https://listings.example.com/barn",
      }),
    ).toEqual(["https://barn.com/", "https://listings.example.com/barn"]);
    expect(hrefs({ contactWebsite: "https://barn.com", sourceUrl: "https://barn.com/" })).toEqual([
      "https://barn.com/",
    ]);
    // Addresses the link lookup refuses are never tried.
    expect(hrefs({ contactWebsite: "http://intranet.corp/", sourceUrl: null })).toEqual([]);
  });
});

describe("field guide and fix lists (ADR-079)", () => {
  it("describes every field once, in the column picker's groups, with the wedding's currency", () => {
    const guide = candidateImportGuide("EUR");
    expect(guide.map((g) => g.field).sort()).toEqual([...CANDIDATE_IMPORT_FIELDS].sort());
    expect(guide.filter((g) => g.required).map((g) => g.field)).toEqual(["type", "name"]);
    expect(guide.every((g) => g.group && g.accepts && g.description)).toBe(true);
    expect(guide.find((g) => g.field === "price")?.description).toContain("EUR");
  });

  it("never keeps a fix list's What to fix column in notes", () => {
    const { options, mapping } = preview(
      `${FIX_LIST_HEADING},Name,Type,Phone\n"Type: We don't know that.",Bloom,Florist,555 0100\n`,
    );
    expect(options.keepInNotes).toEqual([3]);
    expect(mapping.name).toBe(1);
  });
});
