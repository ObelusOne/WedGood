import { describe, expect, it } from "vitest";
import {
  emptySavedState,
  mergeField,
  planReview,
  reviewPayload,
  reviewSummary,
  type ReviewInput,
  type SavedState,
} from "./review";

const SAVED_ID = "11111111-1111-4111-8111-111111111111";
const SPACE_ID = "22222222-2222-4222-8222-222222222222";

const venue: SavedState = {
  category: "venue",
  answers: [],
  goodToKnow: [],
  kind: "venue",
  name: "Harbour Hall",
  facts: {
    seatedCapacity: 120,
    ceremonyCapacity: null,
    maxGuests: null,
    pricingDisplay: null,
    contactWebsite: "https://harbour.example/",
    generalEmail: "events@harbour.example",
    contactName: null,
    contactEmail: null,
  },
  spaces: [{ id: SPACE_ID, name: "Garden Room", seated: null, standing: 90, version: 3 }],
  inclusions: [
    { need: "food", status: "included", note: null, version: 2 },
    { need: "bar", status: "extra", note: "Cash bar", version: 1 },
  ],
};

function input(over: Partial<ReviewInput>): ReviewInput {
  return {
    type: "brochure",
    record: { mode: "saved", id: SAVED_ID },
    facts: {},
    spaces: [],
    inclusions: [],
    quotes: [],
    useFile: [],
    ...over,
  };
}

function plan(over: Partial<ReviewInput>, saved: SavedState | null = venue) {
  const result = planReview(input(over), saved, "USD");
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.plan;
}

describe("mergeField", () => {
  it("fills an empty saved value", () => {
    expect(mergeField(null, 150, false).outcome).toBe("fill");
  });
  it("writes nothing when the file gives nothing", () => {
    expect(mergeField(120, null, true).outcome).toBe("unknown");
    expect(mergeField(null, null, true).outcome).toBe("unknown");
  });
  it("treats equal values as the same, ignoring case and spacing in text", () => {
    expect(mergeField(120, 120, false).outcome).toBe("same");
    expect(mergeField("From  $9,500", "from $9,500", false).outcome).toBe("same");
  });
  it("keeps the saved value on a conflict unless the file's is chosen", () => {
    expect(mergeField(120, 150, false).outcome).toBe("conflict");
    expect(mergeField(120, 150, true).outcome).toBe("replace");
  });
});

describe("facts", () => {
  it("fills only empty fields and keeps conflicts", () => {
    const p = plan({
      facts: {
        seatedCapacity: "150",
        ceremonyCapacity: "180",
        generalEmail: "Events@Harbour.example",
      },
    });
    const by = Object.fromEntries(p.facts.map((f) => [f.key, f.plan.outcome]));
    expect(by).toMatchObject({
      seatedCapacity: "conflict",
      ceremonyCapacity: "fill",
      generalEmail: "same",
    });
    expect(reviewPayload(p).facts).toEqual({ ceremony_capacity: { value: 180, mode: "fill" } });
  });

  it("replaces a saved value only when chosen", () => {
    const p = plan({ facts: { seatedCapacity: "150" }, useFile: ["fact:seatedCapacity"] });
    expect(reviewPayload(p).facts).toEqual({ seated_capacity: { value: 150, mode: "replace" } });
  });

  it("never turns a blank into zero", () => {
    const p = plan({ facts: { seatedCapacity: "", maxGuests: "  " } });
    expect(reviewPayload(p).facts).toEqual({});
  });

  it("refuses zero and bad formats with a reason per field", () => {
    const r = planReview(
      input({ facts: { maxGuests: "0", contactEmail: "not an email", contactWebsite: "ftp://x" } }),
      venue,
      "USD",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual([
        "facts.contactEmail",
        "facts.contactWebsite",
        "facts.maxGuests",
      ]);
    }
  });

  it("adds https:// to a bare website and compares it with the saved one", () => {
    const p = plan({ facts: { contactWebsite: "harbour.example" } });
    expect(p.facts.find((f) => f.key === "contactWebsite")?.plan.outcome).toBe("same");
  });

  it("gives vendors no venue-only fields", () => {
    const saved = { ...emptySavedState("vendor", "Lens & Co"), facts: venue.facts };
    const p = plan({ facts: { seatedCapacity: "80", contactName: "Sam" } }, saved);
    expect(p.facts.map((f) => f.key)).not.toContain("seatedCapacity");
    expect(reviewPayload(p).facts).toEqual({ contact_name: { value: "Sam", mode: "fill" } });
  });

  it("fills everything on a new record", () => {
    const p = plan(
      {
        record: { mode: "new", kind: "venue", category: "venue", name: "  Old  Mill " },
        facts: { seatedCapacity: "90" },
      },
      emptySavedState("venue", ""),
    );
    const payload = reviewPayload(p);
    expect(payload.record).toEqual({
      mode: "new",
      kind: "venue",
      category: "venue",
      name: "Old Mill",
    });
    expect(payload.facts).toEqual({ seated_capacity: { value: 90, mode: "fill" } });
  });
});

describe("spaces", () => {
  it("adds new spaces and fills a saved space's empty capacity by name", () => {
    const p = plan({
      spaces: [
        { name: "garden  room", seated: "60", standing: "100" },
        { name: "Terrace", seated: "40", standing: "" },
        { name: "", seated: "", standing: "" },
      ],
    });
    const payload = reviewPayload(p);
    expect(payload.spaces).toEqual([
      { id: SPACE_ID, version: 3, seated: { value: 60, mode: "fill" } },
      { name: "Terrace", seated: 40, standing: null },
    ]);
    expect(p.spaces[0]!.standing.outcome).toBe("conflict");
  });

  it("refuses a space listed twice or without a name", () => {
    const r = planReview(
      input({
        spaces: [
          { name: "Loft", seated: "", standing: "" },
          { name: "loft", seated: "", standing: "" },
          { name: "", seated: "20", standing: "" },
        ],
      }),
      venue,
      "USD",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["spaces.1.name", "spaces.2.name"]);
  });
});

describe("What's included", () => {
  it("adds a new need, adds a note to the same status, and keeps a different status", () => {
    const p = plan({
      inclusions: [
        { need: "florals", status: "must_use", note: "" },
        { need: "food", status: "included", note: "Three courses" },
        { need: "bar", status: "included", note: "" },
        { need: "music", status: "", note: "ignored" },
      ],
    });
    expect(p.inclusions.map((i) => [i.need, i.outcome])).toEqual([
      ["florals", "fill"],
      ["food", "fill"],
      ["bar", "conflict"],
    ]);
    expect(reviewPayload(p).inclusions).toEqual([
      { need: "florals", status: "must_use", note: null, mode: "fill", version: 0 },
      { need: "food", status: "included", note: "Three courses", mode: "fill", version: 2 },
    ]);
  });

  it("replaces a status when chosen and keeps the saved note when the file has none", () => {
    const p = plan({
      inclusions: [{ need: "bar", status: "included", note: "" }],
      useFile: ["need:bar"],
    });
    expect(reviewPayload(p).inclusions).toEqual([
      { need: "bar", status: "included", note: "Cash bar", mode: "replace", version: 1 },
    ]);
  });
});

describe("sources and Good to know (ADR-082 amendment)", () => {
  it("keeps the file's words with each need it writes, in the payload", () => {
    const p = plan({
      inclusions: [
        {
          need: "rentals",
          status: "included",
          note: "",
          evidence: "Tables and chairs are included.",
        },
        { need: "music", status: "not_offered", note: "" },
      ],
    });
    expect(p.inclusions.map((i) => [i.need, i.evidence])).toEqual([
      ["rentals", "Tables and chairs are included."],
      ["music", null],
    ]);
    const payload = reviewPayload(p);
    expect(payload.inclusions[0]).toMatchObject({ evidence: "Tables and chairs are included." });
    expect(payload.inclusions[1]).not.toHaveProperty("evidence");
  });

  it("adds new lines, keeps ones already listed, and drops blanks and repeats", () => {
    const p = plan(
      {
        goodToKnow: [
          { body: " Music must end by  11:00 pm. ", evidence: "Music must end by 11:00 pm." },
          { body: "no confetti" },
          { body: "   " },
          { body: "MUSIC MUST END BY 11:00 PM." },
        ],
      },
      { ...venue, goodToKnow: ["No confetti"] },
    );
    expect(p.goodToKnow).toEqual([
      {
        body: "Music must end by 11:00 pm.",
        evidence: "Music must end by 11:00 pm.",
        outcome: "add",
      },
      { body: "no confetti", evidence: null, outcome: "same" },
    ]);
    expect(reviewPayload(p).goodToKnow).toEqual([
      { body: "Music must end by 11:00 pm.", evidence: "Music must end by 11:00 pm." },
    ]);
    const lines = reviewSummary(p, { hasBooking: false });
    expect(lines).toContainEqual({
      tone: "change",
      text: "Good to know: Music must end by 11:00 pm.",
    });
    expect(lines).toContainEqual({ tone: "kept", text: "Good to know already has “no confetti”." });
  });

  it("refuses a long line, too many in all, and keeps Good to know to files with details", () => {
    const long = planReview(input({ goodToKnow: [{ body: "x".repeat(201) }] }), venue, "USD");
    expect(long.ok === false && long.errors["goodToKnow.0"]).toBe("Keep it to 200 characters.");
    const full = planReview(
      input({ goodToKnow: [{ body: "One more" }] }),
      { ...venue, goodToKnow: Array.from({ length: 30 }, (_, i) => `Rule ${i}`) },
      "USD",
    );
    expect(full.ok === false && full.errors.goodToKnow).toBe(
      "A record can list up to 30 things in Good to know.",
    );
    // A contract's or an unassigned file's lines aren't planned.
    expect(plan({ type: "contract", goodToKnow: [{ body: "No confetti" }] }).goodToKnow).toEqual(
      [],
    );
    expect(
      plan({ type: "other", record: { mode: "none" }, goodToKnow: [{ body: "No confetti" }] }, null)
        .goodToKnow,
    ).toEqual([]);
  });
});

describe("quotes", () => {
  const line = (over: Record<string, string>) => ({
    description: "Dinner",
    costMode: "per_guest",
    amount: "95",
    minQty: "80",
    ...over,
  });

  it("keeps each package as its own quote and never adds them together", () => {
    const p = plan({
      type: "package_menu",
      quotes: [
        { title: "Silver", validUntil: "", notes: "", lines: [line({})] },
        { title: "Gold", validUntil: "2027-03-01", notes: "", lines: [line({ amount: "120" })] },
      ],
    });
    const payload = reviewPayload(p);
    expect(payload.quotes.map((q) => q.title)).toEqual(["Silver", "Gold"]);
    expect(payload.quotes[1]!.lines[0]).toMatchObject({
      costMode: "per_guest",
      amountMinor: 12000,
      minQty: 80,
    });
    const summary = reviewSummary(p, { hasBooking: false })
      .map((l) => l.text)
      .join("\n");
    expect(summary).toContain("2 packages as separate quotes to compare, never added together");
    expect(summary).not.toMatch(/\$|total/i);
  });

  it("keeps a blank amount unknown and says so", () => {
    const p = plan({
      type: "quote",
      quotes: [{ title: "Quote", validUntil: "", notes: "", lines: [line({ amount: "" })] }],
    });
    expect(reviewPayload(p).quotes[0]!.lines[0]!.amountMinor).toBeNull();
    expect(reviewSummary(p, { hasBooking: false }).map((l) => l.text)).toContain(
      "Quote “Quote”: 1 cost, 1 without a figure yet.",
    );
  });

  it("links an included cost to an earlier line by position, skipping blank lines", () => {
    const p = plan({
      type: "quote",
      quotes: [
        {
          title: "Quote",
          validUntil: "",
          notes: "",
          lines: [
            { description: "", amount: "" },
            line({}),
            { description: "Cake cutting", costMode: "included", includedIn: "1" },
            { description: "Service charge", costMode: "percent", ratePercent: "22" },
          ],
        },
      ],
    });
    expect(
      reviewPayload(p).quotes[0]!.lines.map((l) => [l.description, l.includedIn, l.rateBp]),
    ).toEqual([
      ["Dinner", null, null],
      ["Cake cutting", 0, null],
      ["Service charge", null, 2200],
    ]);
  });

  it("refuses an included cost pointing at a later line, and bad amounts", () => {
    const r = planReview(
      input({
        type: "quote",
        quotes: [
          {
            title: "",
            validUntil: "soon",
            notes: "",
            lines: [
              { description: "Cake cutting", costMode: "included", includedIn: "1" },
              line({ amount: "abc" }),
            ],
          },
        ],
      }),
      venue,
      "USD",
    );
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(Object.keys(r.errors).sort()).toEqual([
        "quotes.0.lines.0.includedIn",
        "quotes.0.lines.1.amount",
        "quotes.0.title",
        "quotes.0.validUntil",
      ]);
  });

  it("uses only the first option for a quote, and needs one for a package menu", () => {
    const one = plan({
      type: "quote",
      quotes: [
        { title: "A", validUntil: "", notes: "", lines: [] },
        { title: "B", validUntil: "", notes: "", lines: [] },
      ],
    });
    expect(one.quotes.map((q) => q.title)).toEqual(["A"]);
    const r = planReview(input({ type: "package_menu", quotes: [] }), venue, "USD");
    expect(r.ok).toBe(false);
  });

  it("ignores facts typed before the type changed", () => {
    const p = plan({
      type: "quote",
      facts: { seatedCapacity: "999" },
      quotes: [{ title: "A", validUntil: "", notes: "", lines: [] }],
    });
    expect(reviewPayload(p).facts).toEqual({});
  });
});

describe("record and summary", () => {
  it("needs a record for anything but other", () => {
    for (const type of ["brochure", "quote", "package_menu", "contract", "receipt"] as const) {
      const r = planReview(input({ type, record: { mode: "none" } }), null, "USD");
      expect(r.ok, type).toBe(false);
    }
    expect(planReview(input({ type: "other", record: { mode: "none" } }), null, "USD").ok).toBe(
      true,
    );
  });

  it("needs a name and a vendor kind for someone new", () => {
    const r = planReview(
      input({ record: { mode: "new", kind: "vendor", category: "", name: " " } }),
      emptySavedState("vendor", ""),
      "USD",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["record.category", "record.name"]);
  });

  it("names every change and every kept value", () => {
    const p = plan({
      facts: { seatedCapacity: "150", ceremonyCapacity: "180" },
      spaces: [{ name: "Terrace", seated: "40", standing: "" }],
      inclusions: [{ need: "bar", status: "included", note: "" }],
    });
    expect(reviewSummary(p, { hasBooking: false })).toEqual([
      { tone: "kept", text: "Keeps seated guests as 120; the file says 150." },
      { tone: "change", text: "Ceremony guests: 180." },
      { tone: "change", text: "Adds the space “Terrace” (40 seated)." },
      { tone: "kept", text: "Keeps Bar and drinks as Extra cost; the file says Included." },
      { tone: "change", text: "Keeps the file with Harbour Hall." },
      { tone: "change", text: "Marks this item as done." },
    ]);
  });

  it("says a contract and a receipt continue in the booking flows", () => {
    const contract = reviewSummary(plan({ type: "contract" }), { hasBooking: false }).map(
      (l) => l.text,
    );
    expect(contract).toContain(
      "Then opens Record a booking, which asks you to confirm before anything is booked.",
    );
    const receipt = reviewSummary(plan({ type: "receipt" }), { hasBooking: true }).map(
      (l) => l.text,
    );
    expect(receipt).toContain(
      "Then opens Record a payment on the booking, which you confirm there.",
    );
  });
});

describe("Still to ask answers (INTAKE-4)", () => {
  it("fills an unanswered question, keeps Not charged apart from words, skips blanks", () => {
    const p = plan({
      type: "quote",
      quotes: [{ title: "Dinner", validUntil: "", notes: "", lines: [] }],
      answers: [
        { question: "deposit", answer: " 50%  at signing ", notCharged: false },
        { question: "service_charge", answer: "", notCharged: true },
        { question: "tax", answer: "", notCharged: false },
      ],
    });
    expect(reviewPayload(p).answers).toEqual([
      { question: "deposit", status: "answered", answer: "50% at signing" },
      { question: "service_charge", status: "not_charged", answer: null },
    ]);
    const lines = reviewSummary(p, { hasBooking: false }).map((l) => l.text);
    expect(lines).toContain("Still to ask, deposit: 50% at signing.");
    expect(lines).toContain("Still to ask, service charge: Not charged.");
  });

  it("keeps an answer saved meanwhile and says so", () => {
    const saved: SavedState = {
      ...venue,
      answers: [{ question: "deposit", status: "not_charged", answer: null, version: 2 }],
    };
    const p = plan(
      { answers: [{ question: "deposit", answer: "$500", notCharged: false }] },
      saved,
    );
    expect(reviewPayload(p).answers).toEqual([]);
    expect(reviewSummary(p, { hasBooking: false })).toContainEqual({
      tone: "kept",
      text: "Keeps the saved answer for deposit: No deposit.",
    });
  });

  it("refuses a question the kind doesn't ask, and words with Not charged", () => {
    const r = planReview(
      input({
        answers: [
          { question: "travel", answer: "$1/mile", notCharged: false },
          { question: "tax", answer: "8%", notCharged: true },
        ],
      }),
      venue,
      "USD",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["answers.tax", "answers.travel"]);
  });

  it("asks a new vendor's questions by its kind", () => {
    const p = plan(
      {
        type: "other",
        record: { mode: "new", kind: "vendor", category: "photographer", name: "Lens & Co" },
        answers: [{ question: "travel", answer: "", notCharged: true }],
      },
      emptySavedState("vendor", "Lens & Co", "photographer"),
    );
    expect(reviewPayload(p).answers).toEqual([
      { question: "travel", status: "not_charged", answer: null },
    ]);
  });

  it("has no answers without a record", () => {
    const p = plan(
      {
        type: "other",
        record: { mode: "none" },
        answers: [{ question: "tax", answer: "8%", notCharged: false }],
      },
      null,
    );
    expect(p.answers).toEqual([]);
  });
});
