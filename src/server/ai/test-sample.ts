/**
 * The file "Test the connection" reads (INTAKE-6): a short, invented florist email, byte for byte
 * the committed sample `tests/fixtures/intake/content/quote-email.txt`, so the fixture provider has
 * its recorded answer and a live test sends a few hundred tokens of made-up text and nothing else.
 */
export const TEST_SAMPLE_NAME = "quote-email.txt";
export const TEST_SAMPLE_TEXT =
  "From: Jo at Bloom Example Florals\nSubject: Flowers quote\n\nHi Sam and Alex,\n\nThanks for your note. For 12 tables we'd suggest centerpieces at $85 each, a bridal bouquet at $250, and eight boutonnieres at $18 each. Delivery and setup is $120.\n\nLet me know!\nJo\n";

/** The sample wedding the test is read for: invented, the same as the sample set's manifest. */
export const TEST_SAMPLE_CONTEXT = {
  currency: "USD",
  weddingDate: "2027-09-11",
  timeZone: "America/New_York",
  guestTarget: 120,
  planningCount: 120,
  events: ["Ceremony", "Reception"],
  records: [
    { name: "Harbour Hall Example", kind: "venue" as const, category: "venue" },
    { name: "Lens & Light Example", kind: "vendor" as const, category: "photographer" },
    { name: "Bloom Example Florals", kind: "vendor" as const, category: "florist" },
  ],
};
