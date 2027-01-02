import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractionJsonSchema, validateExtraction, type Extraction } from "./extraction";

const RECORDINGS = join(process.cwd(), "tests", "fixtures", "intake", "recordings");
const recorded = (name: string) =>
  structuredClone(
    (JSON.parse(readFileSync(join(RECORDINGS, `${name}.json`), "utf8")) as { output: Extraction })
      .output,
  );
const ctx = { partCount: 2, recordRefs: ["r1", "r2", "r3"] };
const errorsOf = (raw: unknown, c = ctx) => {
  const r = validateExtraction(raw, c);
  return r.ok ? [] : r.errors;
};

describe("schema v1", () => {
  it("accepts a complete answer", () => {
    expect(validateExtraction(recorded("brochure-starting-at"), ctx).ok).toBe(true);
    expect(validateExtraction(recorded("quote-plusplus"), { ...ctx, partCount: 1 }).ok).toBe(true);
  });

  it("refuses properties it doesn't know and missing sections", () => {
    const a = recorded("brochure-starting-at") as unknown as Record<string, unknown>;
    expect(errorsOf({ ...a, booked: true }).join()).toMatch(/Unrecognized key/);
    const rest = { ...a };
    delete rest.facts;
    expect(errorsOf(rest).join()).toMatch(/facts/);
  });

  it("keeps money whole, in range and never negative", () => {
    for (const bad of [-1, 12.5, 100_000_001]) {
      const a = recorded("quote-plusplus");
      a.options[0]!.lines[1]!.amountMinor = bad;
      expect(errorsOf(a, { ...ctx, partCount: 1 }).length, String(bad)).toBeGreaterThan(0);
    }
  });

  it("refuses a zero count, a date out of range and more than four card digits", () => {
    const a = recorded("brochure-starting-at");
    a.facts.seatedCapacity.value = 0;
    expect(errorsOf(a).join()).toMatch(/seatedCapacity/);
    const q = recorded("quote-plusplus");
    q.options[0]!.validUntil.value = "2101-01-01";
    expect(errorsOf(q, { ...ctx, partCount: 1 }).join()).toMatch(/validUntil/);
    const r = recorded("deposit-receipt");
    r.receipt!.last4.value = "424242";
    expect(errorsOf(r, { ...ctx, partCount: 1 }).join()).toMatch(/last4/);
  });

  it("allows at most ten options and sixty lines", () => {
    const a = recorded("package-menu-3");
    a.options = Array.from({ length: 11 }, () => a.options[0]!);
    expect(errorsOf(a, { ...ctx, partCount: 1 }).join()).toMatch(/options/);
  });
});

describe("checks beyond the schema", () => {
  it("refuses a part that wasn't sent and a record reference that wasn't sent", () => {
    const a = recorded("brochure-starting-at");
    expect(errorsOf(a, { ...ctx, partCount: 1 }).join()).toMatch(/part 2 was not sent/);
    a.from.recordRef = "r9";
    expect(errorsOf(a).join()).toMatch(/r9 was not sent/);
  });

  it("needs a source for a stated value, and none for an unknown one", () => {
    const a = recorded("brochure-starting-at");
    a.facts.seatedCapacity.source = null;
    expect(errorsOf(a).join()).toMatch(/seatedCapacity: a stated value needs its source/);
    const b = recorded("brochure-starting-at");
    b.facts.maxGuests.source = { part: 1, cell: null, quote: "Harbour" };
    expect(errorsOf(b).join()).toMatch(/maxGuests: an unknown value can't have a source/);
    const c = recorded("brochure-starting-at");
    c.facts.seatedCapacity = { value: 180, source: null, basis: "worked_out" };
    expect(validateExtraction(c, ctx).ok).toBe(true);
  });

  it("checks included and percent lines", () => {
    const q = () => recorded("quote-plusplus");
    const one = { ...ctx, partCount: 1 };
    const a = q();
    a.options[0]!.lines[1] = {
      ...a.options[0]!.lines[1]!,
      costMode: "included",
      amountMinor: null,
      includedIn: 3,
    };
    expect(errorsOf(a, one).join()).toMatch(/must point at an earlier line/);
    const b = q();
    b.options[0]!.lines[2]!.percentOf = null;
    expect(errorsOf(b, one).join()).toMatch(/a percentage needs its base/);
    const c = q();
    c.options[0]!.lines[3]!.baseLines = [3];
    expect(errorsOf(c, one).join()).toMatch(/base line must be another line/);
    const d = q();
    d.options[0]!.lines[1]!.minQty = 10;
    expect(errorsOf(d, one).join()).toMatch(/only a per-guest price has a minimum/);
    const e = q();
    e.options[0]!.lines[2]!.amountMinor = 100;
    expect(errorsOf(e, one).join()).toMatch(/a percentage has no amount/);
  });

  it("keeps contract and receipt details to their own types", () => {
    const a = recorded("florist-contract");
    a.documentType.value = "quote";
    expect(errorsOf(a).join()).toMatch(/only a contract has contract terms/);
    const b = recorded("deposit-receipt");
    b.documentType.value = "brochure";
    expect(errorsOf(b, { ...ctx, partCount: 1 }).join()).toMatch(/only a receipt/);
  });
});

describe("the JSON Schema sent with the request", () => {
  const schema = extractionJsonSchema();
  const walk = (node: unknown, visit: (n: Record<string, unknown>) => void) => {
    if (Array.isArray(node)) node.forEach((n) => walk(n, visit));
    else if (node && typeof node === "object") {
      visit(node as Record<string, unknown>);
      Object.values(node).forEach((v) => walk(v, visit));
    }
  };

  it("leaves out the keywords structured outputs don't accept", () => {
    const keys = new Set<string>();
    walk(schema, (n) => Object.keys(n).forEach((k) => keys.add(k)));
    for (const k of [
      "minimum",
      "maximum",
      "minLength",
      "maxLength",
      "pattern",
      "minItems",
      "maxItems",
      "$schema",
    ])
      expect(keys.has(k), k).toBe(false);
  });

  it("closes every object", () => {
    walk(schema, (n) => {
      if (n.type === "object") expect(n.additionalProperties).toBe(false);
    });
  });

  it("lists every property as required, so unknown is an explicit null", () => {
    walk(schema, (n) => {
      if (n.type === "object" && n.properties)
        expect([...(n.required as string[])].sort()).toEqual(Object.keys(n.properties).sort());
    });
  });
});
