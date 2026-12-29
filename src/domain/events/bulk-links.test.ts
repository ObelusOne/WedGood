import { describe, expect, it } from "vitest";
import {
  BULK_LINK_LIMIT,
  BULK_STATUS_LABEL,
  bulkCounts,
  bulkCreateLabel,
  bulkEventLine,
  bulkEventSummaries,
  bulkFilterOf,
  bulkLinksCsv,
  bulkPeopleLine,
  bulkPeopleLines,
  bulkPreviewLines,
  bulkResultPeople,
  bulkRowEvents,
  bulkSelectionTotals,
  bulkSkipLines,
  bulkTokensNeeded,
  defaultBulkSelection,
  hasLeftOutEvent,
  parseBulkDates,
  parseBulkPeople,
  parseBulkSkips,
  type BulkLinkResult,
  type BulkPreviewRow,
} from "./bulk-links";

/** A row of the check. A "new" row's people are on both events A and B unless told otherwise. */
const row = (
  key: string,
  status: BulkPreviewRow["status"],
  guests = status === "new" ? 2 : 0,
  plusOne = false,
  extra: Partial<BulkPreviewRow> = {},
): BulkPreviewRow => ({
  key,
  label: key,
  status,
  guests,
  plusOne,
  events: status === "new" ? ["A", "B"] : [],
  people:
    status === "new"
      ? Array.from({ length: guests }, (_, i) => ({ name: `${key}${i}`, events: ["A", "B"] }))
      : [],
  skipped: [],
  ...extra,
});

const names = new Map([
  ["A", "Ceremony"],
  ["B", "Reception"],
  ["C", "Golf outing"],
]);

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
      partial: 0,
      hasLink: 2,
      prepared: 0,
      expired: 0,
      revokedBefore: 1,
      tooLarge: 1,
    });
  });

  it("counts a row that gets links but has an event left out for a reason worth seeing", () => {
    const c = bulkCounts([
      row("a", "new", 2, false, { skipped: [{ event: "C", reason: "household_link", guests: 1 }] }),
      // Everyone already linked at the other event is not worth a note.
      row("b", "new", 2, false, { skipped: [{ event: "C", reason: "has_link", guests: 2 }] }),
      row("c", "has_link", 0, false, { skipped: [{ event: "A", reason: "expired", guests: 1 }] }),
    ]);
    expect(c.partial).toBe(1);
  });

  it("is all zeros for no rows", () => {
    expect(bulkCounts([])).toEqual({
      eligible: 0,
      people: 0,
      withPlusOne: 0,
      partial: 0,
      hasLink: 0,
      prepared: 0,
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
    expect(bulkCreateLabel(42, 118)).toBe(
      "Prepare invitations for 42 households and guests (118 people)",
    );
    expect(bulkCreateLabel(1, 1)).toBe("Prepare invitations for 1 household or guest (1 person)");
  });
});

describe("bulkTokensNeeded", () => {
  const on = (...events: string[]) => ({ events });

  it("counts each ticked row's own events, with one link for all of them only when several", () => {
    expect(bulkTokensNeeded([on("A"), on("A"), on("B")])).toBe(3);
    expect(bulkTokensNeeded([on("A", "B"), on("A", "B"), on("A", "B")])).toBe(9);
    // Mixed rows: one event (1), two events (3), three events (4).
    expect(bulkTokensNeeded([on("A"), on("A", "B"), on("A", "B", "C")])).toBe(8);
    expect(bulkTokensNeeded([])).toBe(0);
    expect(bulkTokensNeeded(Array.from({ length: 200 }, () => on(..."ABCDEFGHIJKL")))).toBe(2600);
  });
});

describe("bulkEventSummaries", () => {
  it("counts who is on each event's list without a link, among rows that can get links", () => {
    const rows = [
      row("h1", "new", 2, false, {
        events: ["A", "B"],
        people: [
          { name: "Ada", events: ["A", "B"] },
          { name: "Bo", events: ["A"] },
        ],
      }),
      row("h2", "new", 1, false, { events: ["A"], people: [{ name: "Cy", events: ["A"] }] }),
      // Not counted: no link can be made for it.
      row("h3", "has_link"),
    ];
    expect(bulkEventSummaries(rows, ["A", "B", "C"])).toEqual([
      { eventId: "A", people: 3, rows: 2, blocked: 0 },
      { eventId: "B", people: 1, rows: 1, blocked: 0 },
      { eventId: "C", people: 0, rows: 0, blocked: 0 },
    ]);
  });

  it("counts who can't be given a link on an event, from every row, but not who already has one", () => {
    const rows = [
      row("h1", "new", 1, false, {
        events: ["B"],
        people: [{ name: "Ada", events: ["B"] }],
        skipped: [
          { event: "A", reason: "has_link", guests: 1 },
          { event: "A", reason: "household_link", guests: 2 },
        ],
      }),
      row("h2", "expired", 0, false, { skipped: [{ event: "A", reason: "expired", guests: 1 }] }),
      row("h3", "revoked_before", 0, false, {
        skipped: [{ event: "B", reason: "revoked_before", guests: 1 }],
      }),
      row("h4", "has_link", 0, false, { skipped: [{ event: "A", reason: "has_link", guests: 4 }] }),
    ];
    const [a, b] = bulkEventSummaries(rows, ["A", "B"]);
    expect(a).toEqual({ eventId: "A", people: 0, rows: 0, blocked: 3 });
    expect(b).toEqual({ eventId: "B", people: 1, rows: 1, blocked: 1 });
  });

  it("is empty-handed for no rows", () => {
    expect(bulkEventSummaries([], ["A"])).toEqual([
      { eventId: "A", people: 0, rows: 0, blocked: 0 },
    ]);
  });
});

describe("bulkEventLine", () => {
  it("says who is waiting, and who can't be given a link here", () => {
    expect(bulkEventLine({ people: 1, blocked: 0 })).toBe(
      "1 person on its list without an invitation",
    );
    expect(bulkEventLine({ people: 12, blocked: 0 })).toBe(
      "12 people on its list without an invitation",
    );
    expect(bulkEventLine({ people: 2, blocked: 1 })).toBe(
      "2 people on its list without an invitation · 1 can't be invited here",
    );
    expect(bulkEventLine({ people: 0, blocked: 0 })).toBe("Everyone on its list has an invitation");
    expect(bulkEventLine({ people: 0, blocked: 3 })).toBe(
      "Nobody can be invited here · 3 can't be invited here",
    );
  });
});

describe("what a row says about its events", () => {
  const mixed = row("The Examples", "new", 2, false, {
    events: ["A", "B"],
    people: [
      { name: "Ada Example", events: ["A", "B"] },
      { name: "Bo Example", events: ["A"] },
    ],
  });

  it("names the events a row gets links for", () => {
    expect(bulkRowEvents(mixed, names)).toBe("Ceremony, Reception");
    expect(bulkRowEvents({ events: ["Z"] }, names)).toBe("an event");
  });

  it("says who goes to what only when the people differ", () => {
    expect(bulkPeopleLine(mixed, names)).toBe(
      "Ada Example: Ceremony, Reception · Bo Example: Ceremony",
    );
    expect(bulkPeopleLines(mixed, names)).toEqual([
      "Ada Example: Ceremony, Reception",
      "Bo Example: Ceremony",
    ]);
    expect(bulkPeopleLines(row("same", "new", 2), names)).toBeNull();
    expect(bulkPeopleLine(row("same", "new", 2), names)).toBeNull();
    // The same events in another order are the same.
    const reordered = row("same", "new", 1, false, {
      events: ["A", "B"],
      people: [{ name: "Cy", events: ["B", "A"] }],
    });
    expect(bulkPeopleLine(reordered, names)).toBeNull();
  });

  it("names each event left out and why, skipping people who simply already have a link", () => {
    const skipped = row("h", "new", 2, false, {
      skipped: [
        { event: "A", reason: "has_link", guests: 2 },
        { event: "C", reason: "household_link", guests: 1 },
        { event: "B", reason: "expired", guests: 2 },
        { event: "C", reason: "revoked_before", guests: 1 },
      ],
    });
    expect(bulkSkipLines(skipped, names)).toEqual([
      "Golf outing: 1 person isn't on the household's existing link, which stays as it is",
      "Reception: 2 people have links that ended, left alone",
      "Golf outing: 1 person had a link that was revoked, left out",
    ]);
    expect(hasLeftOutEvent(skipped)).toBe(true);
    // A row left alone says every reason, including a link already in place.
    const alone = row("h", "has_link", 0, false, {
      skipped: [{ event: "A", reason: "has_link", guests: 2 }],
    });
    expect(bulkSkipLines(alone, names)).toEqual(["Ceremony: 2 people already have a link"]);
    expect(hasLeftOutEvent(alone)).toBe(false);
  });
});

describe("reading what the database returns", () => {
  it("keeps well-formed people and skips, and reads anything else as none", () => {
    expect(
      parseBulkPeople([
        { name: "Ada", events: ["A", "B"] },
        { name: "Bo", events: ["A"] },
      ]),
    ).toEqual([
      { name: "Ada", events: ["A", "B"] },
      { name: "Bo", events: ["A"] },
    ]);
    expect(
      parseBulkPeople([{ name: 1, events: [] }, null, "x", { name: "Cy", events: [1] }]),
    ).toEqual([]);
    expect(parseBulkPeople(null)).toEqual([]);
    expect(parseBulkPeople({})).toEqual([]);
    expect(parseBulkSkips([{ event: "A", reason: "expired", guests: 2 }])).toEqual([
      { event: "A", reason: "expired", guests: 2 },
    ]);
    expect(
      parseBulkSkips([
        { event: "A", reason: "unknown", guests: 2 },
        { event: "A", reason: "expired" },
        7,
      ]),
    ).toEqual([]);
    expect(parseBulkSkips(undefined)).toEqual([]);
  });
});

describe("bulkPreviewLines", () => {
  it("names the one link for the events they are on when several are chosen", () => {
    const lines = bulkPreviewLines(bulkCounts([row("a", "new", 2), row("b", "new", 1)]), 3);
    expect(lines).toEqual([
      "2 households and guests can be invited to the events they are on (3 people), with one invitation for all of them. Untick anyone you are not ready to invite.",
    ]);
  });

  it("says when some of them have an event that gets no link", () => {
    const lines = bulkPreviewLines(
      bulkCounts([
        row("a", "new", 1, false, { skipped: [{ event: "C", reason: "expired", guests: 1 }] }),
        row("b", "new", 1),
      ]),
      2,
    );
    expect(lines[1]).toBe(
      "1 of them has an event they can't be invited to here, such as one a household already has a link for or one that ended. It is named on the row.",
    );
  });

  it("says a link for one event", () => {
    expect(bulkPreviewLines(bulkCounts([row("a", "new", 1)]), 1)).toEqual([
      "1 household or guest can be invited (1 person). Untick anyone you are not ready to invite.",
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
      "Everyone on these events' guest lists already has an invitation.",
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

describe("bulkResultPeople", () => {
  it("is just the names when everyone is on every event of the link", () => {
    expect(
      bulkResultPeople({
        events: ["Ceremony", "Reception"],
        guests: [
          { name: "Ada Example", events: ["Ceremony", "Reception"] },
          { name: "Bo Example", events: ["Reception", "Ceremony"] },
        ],
      }),
    ).toBe("Ada Example, Bo Example");
  });

  it("gives each person's own events when a household is mixed", () => {
    expect(
      bulkResultPeople({
        events: ["Ceremony", "Reception"],
        guests: [
          { name: "Ada Example", events: ["Ceremony", "Reception"] },
          { name: "Bo Example", events: ["Ceremony"] },
        ],
      }),
    ).toBe("Ada Example (Ceremony, Reception), Bo Example (Ceremony)");
  });
});

describe("bulkLinksCsv", () => {
  const link = (over: Partial<BulkLinkResult> = {}): BulkLinkResult => ({
    label: "The Examples",
    household: true,
    guests: [
      { name: "Ada Example", events: ["Ceremony", "Reception"] },
      { name: "Bo Example", events: ["Ceremony", "Reception"] },
    ],
    events: ["Ceremony", "Reception"],
    url: "https://app.example.test/rsvp/party/abc",
    ...over,
  });
  const solo = (name: string) => ({ name, events: ["Ceremony", "Reception"] });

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

  it("gives each person their own events, so a mixed household stays accurate", () => {
    const csv = bulkLinksCsv([
      link({
        guests: [
          { name: "Ada Example", events: ["Ceremony", "Reception"] },
          { name: "Bo Example", events: ["Ceremony"] },
        ],
      }),
    ])!;
    const lines = csv.trim().split("\r\n");
    expect(lines[1]).toContain("Ada Example,The Examples,Ceremony; Reception,");
    expect(lines[2]).toContain("Bo Example,The Examples,Ceremony,");
  });

  it("leaves the household blank for a guest on their own", () => {
    const csv = bulkLinksCsv([
      link({ label: "Dee Alone", household: false, guests: [solo("Dee Alone")] }),
    ]);
    expect(csv?.split("\r\n")[1]).toMatch(/^Dee Alone,,Ceremony; Reception,/);
  });

  it("neutralizes spreadsheet formulas in every cell", () => {
    const csv = bulkLinksCsv([
      link({
        label: '=HYPERLINK("http://evil.example")',
        guests: ["=1+1", "@SUM(A1)", "+cmd", "-2"].map((name) => ({
          name,
          events: ["=Ceremony"],
        })),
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
    const csv = bulkLinksCsv([link({ guests: [solo('Ada "A" Example, Jr.')] })])!;
    expect(csv).toContain('"Ada ""A"" Example, Jr."');
  });

  it("leaves out a link that cannot be shown, and is null when none can", () => {
    expect(bulkLinksCsv([link({ url: null })])).toBeNull();
    const csv = bulkLinksCsv([link({ url: null }), link({ guests: [solo("Cy Sample")] })])!;
    expect(csv.trim().split("\r\n")).toHaveLength(2);
    expect(bulkLinksCsv([])).toBeNull();
  });
});

describe("people on a prepared invitation (ADR-078)", () => {
  it("are counted and filed under Already invited, and named on their row", () => {
    const rows = [
      row("p", "prepared", 0, false, {
        skipped: [{ event: "A", reason: "prepared", guests: 2 }],
      }),
      row("n", "new"),
    ];
    expect(bulkCounts(rows)).toMatchObject({ eligible: 1, prepared: 1, hasLink: 0 });
    expect(bulkFilterOf("prepared")).toBe("has_link");
    expect(BULK_STATUS_LABEL.prepared).toBe("Invitation not sent yet");
    expect(bulkSkipLines(rows[0]!, new Map([["A", "Ceremony"]]))).toEqual([
      "Ceremony: 2 people already have an invitation, not sent yet",
    ]);
    expect(parseBulkSkips([{ event: "A", reason: "prepared", guests: 1 }])).toEqual([
      { event: "A", reason: "prepared", guests: 1 },
    ]);
    expect(bulkPreviewLines(bulkCounts(rows), 1)).toContain(
      "1 household or guest already has an invitation prepared and not sent yet. It is left alone.",
    );
  });
});
