import { describe, expect, it } from "vitest";
import {
  EVENT_SUGGESTIONS,
  MAX_EVENTS,
  addTypedPick,
  checkEventBatch,
  eventLimitNote,
  kindForEventName,
  pickedEvents,
  readEventBatch,
  startingPicks,
  togglePick,
  tooManyEventsMessage,
} from "./several";

const named = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Event ${i + 1}` }));

describe("kindForEventName", () => {
  it("reads a suggestion or a kind's label, ignoring case and spacing", () => {
    expect(kindForEventName("Ceremony")).toBe("ceremony");
    expect(kindForEventName("  rehearsal   DINNER ")).toBe("rehearsal");
    expect(kindForEventName("Welcome party")).toBe("welcome");
    expect(kindForEventName("Welcome gathering")).toBe("welcome");
  });

  it("calls anything else Other", () => {
    expect(kindForEventName("Golf outing")).toBe("other");
    expect(kindForEventName("Other")).toBe("other");
  });
});

describe("checkEventBatch", () => {
  it("accepts nothing at all unless one is required", () => {
    expect(checkEventBatch([])).toEqual({ ok: true, events: [] });
    expect(checkEventBatch([], { requireOne: true })).toEqual({
      ok: false,
      error: "Choose at least one event.",
    });
  });

  it("tidies names, reads missing kinds from the name and keeps blank dates unknown", () => {
    const result = checkEventBatch([
      { name: "  Ceremony ", localDate: "2027-06-12" },
      { name: "Golf   outing", localDate: "" },
      { name: "Brunch", kind: "brunch", localDate: null },
    ]);
    expect(result).toEqual({
      ok: true,
      events: [
        { name: "Ceremony", kind: "ceremony", localDate: "2027-06-12" },
        { name: "Golf outing", kind: "other", localDate: null },
        { name: "Brunch", kind: "brunch", localDate: null },
      ],
    });
  });

  it("keeps a kind the person gave, even when the name suggests another", () => {
    const result = checkEventBatch([{ name: "Ceremony", kind: "other" }]);
    expect(result.ok && result.events[0]?.kind).toBe("other");
  });

  it("refuses a name twice in the list, ignoring case", () => {
    expect(checkEventBatch([{ name: "Reception" }, { name: "reception " }])).toEqual({
      ok: false,
      error: "reception is in the list twice.",
    });
  });

  it("refuses a name the wedding already uses, naming the event", () => {
    expect(checkEventBatch([{ name: "CEREMONY" }], { existing: ["Ceremony"] })).toEqual({
      ok: false,
      error: "You already have an event called Ceremony.",
    });
  });

  it("allows twelve events in all and counts the ones already there", () => {
    expect(checkEventBatch(named(MAX_EVENTS)).ok).toBe(true);
    expect(checkEventBatch(named(MAX_EVENTS + 1))).toEqual({
      ok: false,
      error: "You can have up to 12 events. Take 1 event off.",
    });
    expect(
      checkEventBatch(named(4), { existing: ["A", "B", "C", "D", "E", "F", "G", "H", "I"] }),
    ).toEqual({ ok: false, error: "You have 9 events already, so you can add 3 more." });
  });

  it("refuses blank, overlong and unknown-kind events", () => {
    expect(checkEventBatch([{ name: "   " }])).toEqual({
      ok: false,
      error: "Give each event a name.",
    });
    expect(checkEventBatch([{ name: "x".repeat(121) }]).ok).toBe(false);
    expect(checkEventBatch([{ name: "x".repeat(120) }]).ok).toBe(true);
    expect(checkEventBatch([{ name: "Gala", kind: "gala" }]).ok).toBe(false);
  });

  it("names the event whose date is not a real date", () => {
    expect(checkEventBatch([{ name: "Brunch", localDate: "2027-02-30" }])).toEqual({
      ok: false,
      error: "Use a real date for Brunch.",
      date: "brunch",
    });
  });
});

describe("tooManyEventsMessage and eventLimitNote", () => {
  it("say how many more fit", () => {
    expect(tooManyEventsMessage(0, 14)).toBe("You can have up to 12 events. Take 2 events off.");
    expect(tooManyEventsMessage(12, 1)).toBe(
      "You already have 12 events, the most a wedding can have.",
    );
    expect(eventLimitNote(0)).toBe("You can add up to 12 events. Turn one off to add another.");
    expect(eventLimitNote(10)).toBe(
      "You have 10 events, so you can add 2 more. Turn one off to add another.",
    );
    expect(eventLimitNote(1)).toBe(
      "You have 1 event, so you can add 11 more. Turn one off to add another.",
    );
  });
});

describe("readEventBatch", () => {
  it("treats a missing or blank field as no events", () => {
    expect(readEventBatch(null)).toEqual([]);
    expect(readEventBatch("")).toEqual([]);
  });

  it("reads a list of events", () => {
    expect(
      readEventBatch(JSON.stringify([{ name: "Brunch", kind: "brunch", localDate: null }])),
    ).toEqual([{ name: "Brunch", kind: "brunch", localDate: null }]);
  });

  it("refuses anything that is not a list of events, as a whole", () => {
    expect(readEventBatch("{not json")).toBeNull();
    expect(readEventBatch(JSON.stringify({ name: "Brunch" }))).toBeNull();
    expect(readEventBatch(JSON.stringify([{ name: 4 }]))).toBeNull();
    expect(readEventBatch(JSON.stringify([{ name: "A", localDate: 20270101 }]))).toBeNull();
    expect(readEventBatch(JSON.stringify([null]))).toBeNull();
    expect(readEventBatch(JSON.stringify(named(51)))).toBeNull();
  });
});

describe("picking events", () => {
  it("starts with every suggestion off, leaving out those already added", () => {
    const all = startingPicks();
    expect(all.map((p) => p.name)).toEqual(EVENT_SUGGESTIONS.map((s) => s.name));
    expect(all.every((p) => !p.on && p.date === "" && p.suggested)).toBe(true);
    expect(startingPicks(["ceremony", "Brunch"]).map((p) => p.name)).toEqual([
      "Reception",
      "Rehearsal dinner",
      "Welcome party",
    ]);
  });

  it("turns chips on and off and sends only the ones that are on", () => {
    let picks = startingPicks();
    picks = togglePick(picks, "ceremony").picks;
    picks = togglePick(picks, "reception").picks;
    picks = togglePick(picks, "ceremony").picks;
    expect(pickedEvents(picks)).toEqual([
      { name: "Reception", kind: "reception", localDate: null },
    ]);
  });

  it("adds a typed name turned on, and turns a matching suggestion on instead of adding it", () => {
    let picks = startingPicks();
    picks = addTypedPick(picks, " Golf  outing ").picks;
    const before = picks.length;
    picks = addTypedPick(picks, "brunch").picks;
    expect(picks).toHaveLength(before);
    expect(pickedEvents(picks)).toEqual([
      { name: "Brunch", kind: "brunch", localDate: null },
      { name: "Golf outing", kind: "other", localDate: null },
    ]);
    expect(addTypedPick(picks, "golf outing").error).toBe("Golf outing is already on your list.");
  });

  it("refuses a blank, overlong or existing name", () => {
    const picks = startingPicks(["Golf outing"]);
    expect(addTypedPick(picks, "  ").error).toBe("Type the event's name first.");
    expect(addTypedPick(picks, "x".repeat(121)).error).toBe("Use 120 characters or fewer.");
    expect(addTypedPick(picks, "GOLF OUTING", ["Golf outing"]).error).toBe(
      "You already have an event called Golf outing.",
    );
  });

  it("refuses a thirteenth event, by chip or by typing, counting those already added", () => {
    let picks = startingPicks();
    for (let i = 1; i <= 7; i += 1) picks = addTypedPick(picks, `Party ${i}`).picks;
    for (const s of EVENT_SUGGESTIONS) picks = togglePick(picks, s.name.toLowerCase()).picks;
    expect(pickedEvents(picks)).toHaveLength(12);
    expect(addTypedPick(picks, "One more").error).toBe(eventLimitNote(0));
    const off = togglePick(picks, "party 1").picks;
    expect(togglePick(off, "party 1").error).toBeUndefined();

    const existing = Array.from({ length: 11 }, (_, i) => `Old ${i}`);
    const few = togglePick(startingPicks(existing), "ceremony").picks;
    expect(togglePick(few, "reception", existing).error).toBe(
      "You have 11 events, so you can add 1 more. Turn one off to add another.",
    );
  });

  it("sends a date only when one was given", () => {
    const picks = togglePick(startingPicks(), "brunch").picks.map((p) =>
      p.key === "brunch" ? { ...p, date: "2027-06-13" } : p,
    );
    expect(pickedEvents(picks)).toEqual([
      { name: "Brunch", kind: "brunch", localDate: "2027-06-13" },
    ]);
  });
});
