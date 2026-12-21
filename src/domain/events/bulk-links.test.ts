import { describe, expect, it } from "vitest";
import {
  BULK_LINK_LIMIT,
  bulkCounts,
  bulkCreateLabel,
  bulkFilterOf,
  bulkLinksCsv,
  bulkPreviewLines,
  bulkSelectionTotals,
  bulkTokensNeeded,
  defaultBulkSelection,
  parseBulkDates,
  type BulkLinkResult,
  type BulkPreviewRow,
} from "./bulk-links";

const row = (
  key: string,
  status: BulkPreviewRow["status"],
  guests = status === "new" ? 2 : 0,
  plusOne = false,
): BulkPreviewRow => ({ key, label: key, status, guests, plusOne });

describe("bulkCounts", () => {
  it("counts each status, the people who can get links and rows with a named plus-one", () => {
    const c = bulkCounts([
      row("a", "new", 3),
      row("b", "new", 1, true),
      row("c", "has_link"),
      row("d", "has_link"),
      row("e", "revoked_before"),
      row("f", "too_large"),
    ]);
    expect(c).toEqual({
      eligible: 2,
      people: 4,
      withPlusOne: 1,
      hasLink: 2,
      expired: 0,
      revokedBefore: 1,
      tooLarge: 1,
    });
  });

  it("is all zeros for no rows", () => {
    expect(bulkCounts([])).toEqual({
      eligible: 0,
      people: 0,
      withPlusOne: 0,
      hasLink: 0,
      expired: 0,
      revokedBefore: 0,
      tooLarge: 0,
    });
  });
});

describe("defaultBulkSelection", () => {
  it("ticks everyone who can get a link except rows with a plus-one a guest named", () => {
    const picked = defaultBulkSelection([
      row("a", "new"),
      row("b", "new", 1, true),
      row("c", "has_link"),
      row("d", "revoked_before"),
      row("e", "too_large"),
      row("f", "new"),
    ]);
    expect([...picked]).toEqual(["a", "f"]);
  });

  it("ticks one call's worth at most, in list order", () => {
    const rows = Array.from({ length: BULK_LINK_LIMIT + 5 }, (_, i) => row(`g${i}`, "new", 1));
    const picked = defaultBulkSelection(rows);
    expect(picked.size).toBe(BULK_LINK_LIMIT);
    expect(picked.has("g0")).toBe(true);
    expect(picked.has(`g${BULK_LINK_LIMIT}`)).toBe(false);
  });
});

describe("bulkSelectionTotals", () => {
  const rows = [
    row("a", "new", 3),
    row("b", "new", 1, true),
    row("c", "has_link"),
    row("d", "new", 2),
  ];

  it("adds up only the ticked rows who can get a link", () => {
    expect(bulkSelectionTotals(rows, new Set(["a", "b"]))).toEqual({
      households: 2,
      people: 4,
      plusOnes: 1,
    });
  });

  it("counts a tick that is not an eligible row for nothing", () => {
    expect(bulkSelectionTotals(rows, new Set(["c", "missing"]))).toEqual({
      households: 0,
      people: 0,
      plusOnes: 0,
    });
  });
});

describe("bulkFilterOf", () => {
  it("groups the statuses the way the check filters them", () => {
    expect(bulkFilterOf("new")).toBe("new");
    expect(bulkFilterOf("has_link")).toBe("has_link");
    expect(bulkFilterOf("revoked_before")).toBe("blocked");
    expect(bulkFilterOf("expired")).toBe("blocked");
    expect(bulkFilterOf("too_large")).toBe("blocked");
  });
});

describe("bulkCreateLabel", () => {
  it("names the count the button will create", () => {
    expect(bulkCreateLabel(42, 118)).toBe("Create links for 42 households and guests (118 people)");
    expect(bulkCreateLabel(1, 1)).toBe("Create links for 1 household or guest (1 person)");
  });
});

describe("bulkTokensNeeded", () => {
  it("adds one link for all events only when there are several events", () => {
    expect(bulkTokensNeeded(3, 1)).toBe(3);
    expect(bulkTokensNeeded(3, 2)).toBe(9);
    expect(bulkTokensNeeded(0, 4)).toBe(0);
    expect(bulkTokensNeeded(200, 12)).toBe(2600);
  });
});

describe("bulkPreviewLines", () => {
  it("names the one link when several events are chosen", () => {
    const lines = bulkPreviewLines(bulkCounts([row("a", "new", 2), row("b", "new", 1)]), 3);
    expect(lines).toEqual([
      "2 households and guests can get one link that covers all 3 events (3 people). Untick anyone you are not ready to invite.",
    ]);
  });

  it("says a link for one event", () => {
    expect(bulkPreviewLines(bulkCounts([row("a", "new", 1)]), 1)).toEqual([
      "1 household or guest can get a link (1 person). Untick anyone you are not ready to invite.",
    ]);
  });

  it("says that rows with a named plus-one start unticked", () => {
    const lines = bulkPreviewLines(
      bulkCounts([row("a", "new", 1, true), row("b", "new", 1, true), row("c", "new", 1)]),
      1,
    );
    expect(lines[1]).toBe(
      "2 of them include someone a guest named as their plus-one. They start unticked, so nobody is invited by accident.",
    );
    expect(bulkPreviewLines(bulkCounts([row("a", "new", 1, true)]), 1)[1]).toMatch(
      /^1 of them includes someone a guest named as their plus-one\. It starts unticked/,
    );
  });

  it("says that existing links are left alone and how to replace one", () => {
    const lines = bulkPreviewLines(
      bulkCounts([row("a", "new", 1), row("b", "has_link"), row("c", "has_link")]),
      2,
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(
      /^2 households and guests already have a link\. They are left alone\./,
    );
    expect(lines[1]).toMatch(/New link/);
  });

  it("explains revoked and large households", () => {
    const rows = [row("a", "new", 1), row("r", "revoked_before"), row("t", "too_large")];
    const text = bulkPreviewLines(bulkCounts(rows), 2).join("\n");
    expect(text).toMatch(/revoked\. It is left out on purpose/);
    expect(text).toMatch(/more than 12 people to invite/);
  });

  it("says that links past their end date are left alone, and why", () => {
    const one = bulkPreviewLines(bulkCounts([row("a", "new", 1), row("x", "expired")]), 1);
    expect(one[1]).toBe(
      "1 household or guest has a link that stopped working on its end date. It is left alone: a new link here would drop the replies already made.",
    );
    const two = bulkPreviewLines(bulkCounts([row("x", "expired"), row("y", "expired")]), 1);
    expect(two[1]).toMatch(/^2 households and guests have links that stopped working/);
  });

  it("says plainly when nobody is left", () => {
    expect(bulkPreviewLines(bulkCounts([row("a", "has_link")]), 1)[0]).toBe(
      "Nobody is left to give a link to for these events.",
    );
  });
});

describe("parseBulkDates", () => {
  const now = new Date("2027-03-01T12:00:00Z");
  const base = { deadline: "", expires: "2027-05-01", timeZone: "America/Chicago", now };

  it("reads the end of each day in the wedding's zone", () => {
    const r = parseBulkDates({ ...base, deadline: "2027-04-01" });
    expect(r).toEqual({
      ok: true,
      deadline: "2027-04-02T04:59:59.000Z",
      expires: "2027-05-02T04:59:59.000Z",
    });
  });

  it("allows no reply-by date", () => {
    const r = parseBulkDates(base);
    expect(r.ok && r.deadline).toBeNull();
  });

  it("asks for an end date, a real one, in the future and within two years", () => {
    const err = (expires: string) => {
      const r = parseBulkDates({ ...base, expires });
      return r.ok ? null : r.errors.expires;
    };
    expect(err("")).toBe("Choose when the links stop working.");
    expect(err("2027-02-30")).toBe("Use a real date.");
    expect(err("tomorrow")).toBe("Use a real date.");
    expect(err("2027-02-28")).toBe("Choose a date in the future.");
    expect(err("2030-01-01")).toBe("Choose a date within two years.");
  });

  it("refuses a past or impossible reply-by date and one after the end date", () => {
    const err = (deadline: string) => {
      const r = parseBulkDates({ ...base, deadline });
      return r.ok ? null : r.errors.deadline;
    };
    expect(err("2027-02-01")).toBe("Choose a date in the future.");
    expect(err("2027-13-01")).toBe("Use a real date.");
    expect(err("2027-06-01")).toBe("The reply-by date should not be after the links stop working.");
    expect(err("2027-05-01")).toBeNull();
  });
});

describe("bulkLinksCsv", () => {
  const link = (over: Partial<BulkLinkResult> = {}): BulkLinkResult => ({
    label: "The Examples",
    household: true,
    guests: ["Ada Example", "Bo Example"],
    events: ["Ceremony", "Reception"],
    url: "https://app.example.test/rsvp/party/abc",
    ...over,
  });

  it("has a header and one row per guest, repeating the household's link", () => {
    expect(bulkLinksCsv([link()])).toBe(
      [
        "Guest,Household,Events,Link",
        "Ada Example,The Examples,Ceremony; Reception,https://app.example.test/rsvp/party/abc",
        "Bo Example,The Examples,Ceremony; Reception,https://app.example.test/rsvp/party/abc",
        "",
      ].join("\r\n"),
    );
  });

  it("leaves the household blank for a guest on their own", () => {
    const csv = bulkLinksCsv([
      link({ label: "Dee Alone", household: false, guests: ["Dee Alone"] }),
    ]);
    expect(csv?.split("\r\n")[1]).toMatch(/^Dee Alone,,Ceremony; Reception,/);
  });

  it("neutralizes spreadsheet formulas in every cell", () => {
    const csv = bulkLinksCsv([
      link({
        label: '=HYPERLINK("http://evil.example")',
        guests: ["=1+1", "@SUM(A1)", "+cmd", "-2"],
        events: ["=Ceremony"],
        url: "https://app.example.test/rsvp/party/abc",
      }),
    ])!;
    const lines = csv.trim().split("\r\n").slice(1);
    expect(lines).toHaveLength(4);
    for (const line of lines) {
      expect(line).toMatch(/^"?'[=@+-]/);
      expect(line).toContain(",'=Ceremony,");
    }
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    // No cell, quoted or not, starts a formula.
    expect(csv).not.toMatch(/(^|,|\r\n)"?[=+@-]/);
  });

  it("quotes names with commas and quotes", () => {
    const csv = bulkLinksCsv([link({ guests: ['Ada "A" Example, Jr.'] })])!;
    expect(csv).toContain('"Ada ""A"" Example, Jr."');
  });

  it("leaves out a link that cannot be shown, and is null when none can", () => {
    expect(bulkLinksCsv([link({ url: null })])).toBeNull();
    const csv = bulkLinksCsv([link({ url: null }), link({ guests: ["Cy Sample"] })])!;
    expect(csv.trim().split("\r\n")).toHaveLength(2);
    expect(bulkLinksCsv([])).toBeNull();
  });
});
