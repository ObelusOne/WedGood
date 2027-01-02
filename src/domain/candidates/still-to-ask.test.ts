import { describe, expect, test } from "vitest";
import { VENDOR_CATEGORIES } from "./categories";
import {
  answerKeysFor,
  answerText,
  openQuestions,
  parseAnswer,
  questionsFor,
  questionsText,
  stillToAsk,
  type AskFacts,
} from "./still-to-ask";

const empty = (category: string, over: Partial<AskFacts> = {}): AskFacts => ({
  category,
  seatedCapacity: null,
  maxGuests: null,
  spaceCapacity: null,
  weddingDate: null,
  availableDates: [],
  availability: null,
  quoteLines: [],
  answers: [],
  ...over,
});

const openKeys = (facts: AskFacts) => openQuestions(stillToAsk(facts)).map((r) => r.key);

describe("questions per kind", () => {
  test("a venue asks about its date, capacity, minimum, charges and terms", () => {
    expect(questionsFor("venue")).toEqual([
      "date",
      "capacity",
      "minimum",
      "service_charge",
      "tax",
      "overtime",
      "deposit",
      "cancellation",
    ]);
  });

  test("a caterer adds travel and keeps service charge; no capacity", () => {
    expect(questionsFor("caterer")).toEqual([
      "date",
      "minimum",
      "service_charge",
      "tax",
      "overtime",
      "travel",
      "deposit",
      "cancellation",
    ]);
  });

  test("a photographer asks about overtime and travel, not minimums or service charge", () => {
    expect(questionsFor("photographer")).toEqual([
      "date",
      "tax",
      "overtime",
      "travel",
      "deposit",
      "cancellation",
    ]);
  });

  test("attire and stationery aren't tied to the wedding date", () => {
    expect(questionsFor("attire")).toEqual(["tax", "deposit", "cancellation"]);
    expect(questionsFor("stationery")).toEqual(["tax", "deposit", "cancellation"]);
  });

  test("every vendor kind asks about tax, deposit and cancellation; only venues ask capacity", () => {
    for (const { value } of VENDOR_CATEGORIES) {
      const qs = questionsFor(value);
      expect(qs, value).toEqual(expect.arrayContaining(["tax", "deposit", "cancellation"]));
      expect(qs, value).not.toContain("capacity");
    }
  });

  test("an unknown category asks what Something else does", () => {
    expect(questionsFor("not-a-kind")).toEqual(questionsFor("other"));
  });

  test("capacity and the date aren't answered with words", () => {
    expect(answerKeysFor("venue")).toEqual([
      "minimum",
      "service_charge",
      "tax",
      "overtime",
      "deposit",
      "cancellation",
    ]);
  });
});

describe("no question for a known value", () => {
  test("a venue with nothing saved has every question open", () => {
    expect(openKeys(empty("venue"))).toEqual(questionsFor("venue"));
  });

  test("capacity closes from seated or most guests, or a space's figure", () => {
    const rows = stillToAsk(empty("venue", { seatedCapacity: 120, maxGuests: 150 }));
    expect(rows.find((r) => r.key === "capacity")?.closed).toEqual({
      by: "record",
      text: "Seats 120, up to 150 guests",
    });
    expect(openKeys(empty("venue", { spaceCapacity: 80 }))).not.toContain("capacity");
  });

  test("with a wedding date, the date closes only when it is among the free dates", () => {
    const date = "2027-09-11";
    expect(
      openKeys(empty("venue", { weddingDate: date, availableDates: ["2027-09-18"] })),
    ).toContain("date");
    const rows = stillToAsk(empty("venue", { weddingDate: date, availableDates: [date] }));
    expect(rows.find((r) => r.key === "date")?.closed?.text).toBe("Free on your date");
  });

  test("without a wedding date, any saved free date answers it", () => {
    expect(openKeys(empty("florist", { availableDates: ["2027-09-18"] }))).not.toContain("date");
  });

  test("a record marked not available closes the date", () => {
    expect(
      openKeys(empty("music", { weddingDate: "2027-09-11", availability: "unavailable" })),
    ).not.toContain("date");
  });

  test("a quote line naming the charge closes it", () => {
    const facts = empty("venue", {
      quoteLines: [
        { description: "Service charge 22%", costMode: "percent", minQty: null },
        { description: "Sales tax", costMode: "percent", minQty: null },
        { description: "Overtime, per extra hour", costMode: "quantity", minQty: null },
      ],
    });
    const rows = stillToAsk(facts);
    expect(rows.find((r) => r.key === "service_charge")?.closed).toEqual({
      by: "quote",
      text: "On the quote: Service charge 22%",
    });
    expect(openKeys(facts)).not.toEqual(expect.arrayContaining(["tax"]));
    expect(openKeys(facts)).not.toContain("overtime");
  });

  test("words are matched whole: taxidermy is not tax, a gratuity is a service charge", () => {
    const facts = empty("caterer", {
      quoteLines: [
        { description: "Taxidermy display", costMode: "fixed", minQty: null },
        { description: "Staff gratuity", costMode: "percent", minQty: null },
        { description: "Delivery", costMode: "fixed", minQty: null },
      ],
    });
    expect(openKeys(facts)).toContain("tax");
    expect(openKeys(facts)).not.toContain("service_charge");
    expect(openKeys(facts)).not.toContain("travel");
  });

  test("a per-guest price with a minimum closes the minimum", () => {
    const rows = stillToAsk(
      empty("caterer", {
        quoteLines: [{ description: "Dinner", costMode: "per_guest", minQty: 120 }],
      }),
    );
    expect(rows.find((r) => r.key === "minimum")?.closed?.text).toBe(
      "At least 120 guests (Dinner)",
    );
  });

  test("a saved answer closes its question with the couple's words", () => {
    const rows = stillToAsk(
      empty("venue", {
        answers: [{ question: "deposit", status: "answered", answer: "50% at signing" }],
      }),
    );
    expect(rows.find((r) => r.key === "deposit")?.closed).toEqual({
      by: "answer",
      text: "50% at signing",
    });
  });
});

describe("Not charged is kept apart from unknown", () => {
  test("Not charged closes the question and reads as such; no answer leaves it open", () => {
    const rows = stillToAsk(
      empty("venue", {
        answers: [
          { question: "service_charge", status: "not_charged", answer: null },
          { question: "minimum", status: "not_charged", answer: null },
          { question: "deposit", status: "not_charged", answer: null },
        ],
      }),
    );
    const closed = (key: string) => rows.find((r) => r.key === key)?.closed;
    expect(closed("service_charge")).toEqual({ by: "none", text: "Not charged" });
    expect(closed("minimum")).toEqual({ by: "none", text: "No minimum" });
    expect(closed("deposit")).toEqual({ by: "none", text: "No deposit" });
    expect(closed("tax")).toBeNull();
  });

  test("a blank answer with nothing ticked is no answer, never zero", () => {
    expect(parseAnswer({ question: "tax", answer: "  ", notCharged: false })).toEqual({
      ok: true,
      value: { question: "tax", status: null, answer: null },
    });
  });

  test("Not charged saves no words", () => {
    expect(parseAnswer({ question: "travel", answer: "", notCharged: true })).toEqual({
      ok: true,
      value: { question: "travel", status: "not_charged", answer: null },
    });
    expect(answerText({ question: "travel", status: "not_charged", answer: null })).toBe(
      "Not charged",
    );
  });

  test("words and Not charged together are refused", () => {
    const r = parseAnswer({ question: "tax", answer: "8%", notCharged: true });
    expect(r.ok).toBe(false);
  });

  test("cancellation can't be Not charged", () => {
    expect(parseAnswer({ question: "cancellation", answer: "", notCharged: true }).ok).toBe(false);
  });

  test("words are trimmed and limited", () => {
    expect(
      parseAnswer({ question: "tax", answer: "  8.875%   on   food ", notCharged: false }),
    ).toEqual({
      ok: true,
      value: { question: "tax", status: "answered", answer: "8.875% on food" },
    });
    expect(parseAnswer({ question: "tax", answer: "x".repeat(301), notCharged: false }).ok).toBe(
      false,
    );
  });

  test("capacity and unknown keys aren't answer questions", () => {
    expect(parseAnswer({ question: "capacity", answer: "100", notCharged: false }).ok).toBe(false);
  });
});

describe("copying", () => {
  test("the open questions become a numbered list, with the wedding date spelled out", () => {
    const text = questionsText(
      stillToAsk(
        empty("photographer", {
          weddingDate: "2027-09-11",
          answers: [{ question: "tax", status: "not_charged", answer: null }],
          quoteLines: [{ description: "Travel fee", costMode: "fixed", minQty: null }],
        }),
      ),
    );
    expect(text).toBe(
      [
        "1. Are you free on Saturday, September 11, 2027?",
        "2. What does an extra hour cost if we run over?",
        "3. How much is the deposit, and when is it due?",
        "4. What happens if we cancel or change the date?",
      ].join("\n"),
    );
  });

  test("without a date, it asks which dates are free; nothing open copies nothing", () => {
    expect(questionsText(stillToAsk(empty("other")))).toMatch(
      /^1\. Which dates do you have free\?/,
    );
    expect(
      questionsText(
        stillToAsk(
          empty("attire", {
            answers: [
              { question: "tax", status: "answered", answer: "Included" },
              { question: "deposit", status: "not_charged", answer: null },
              { question: "cancellation", status: "answered", answer: "No refunds" },
            ],
          }),
        ),
      ),
    ).toBe("");
  });
});
