import { describe, expect, it } from "vitest";
import {
  headcountPhrase,
  listFitSentence,
  listFits,
  venueHeadcount,
  venueListGroups,
  type EventListCount,
  type ListCount,
} from "./headcount";

const list = (name: string, guests: number): ListCount => ({ key: name, name, guests });
const event = (eventName: string, venueId: string | null, guests: number): EventListCount => ({
  eventId: eventName.toLowerCase(),
  eventName,
  venueId,
  guests,
});

describe("venueHeadcount", () => {
  const events = [
    event("Ceremony", "hall", 90),
    event("Reception", "hall", 126),
    event("Brunch", "cafe", 30),
    event("Golf outing", null, 12),
  ];

  it("uses the largest list among the events held at the venue", () => {
    expect(venueHeadcount({ target: 100, events, venueId: "hall" })).toEqual({
      source: "event",
      count: 126,
      eventName: "Reception",
    });
    expect(venueHeadcount({ target: 100, events, venueId: "cafe" })).toEqual({
      source: "event",
      count: 30,
      eventName: "Brunch",
    });
  });

  it("gives a tie to the first event", () => {
    const tied = [event("Ceremony", "hall", 80), event("Reception", "hall", 80)];
    expect(venueHeadcount({ target: null, events: tied, venueId: "hall" })).toMatchObject({
      eventName: "Ceremony",
    });
  });

  it("uses the guest target for a venue no event is held at", () => {
    expect(venueHeadcount({ target: 100, events, venueId: "barn" })).toEqual({
      source: "target",
      count: 100,
    });
    expect(venueHeadcount({ target: 100, events, venueId: null })).toEqual({
      source: "target",
      count: 100,
    });
  });

  it("never takes a list from an event with no venue, even if it matches nothing else", () => {
    expect(venueHeadcount({ target: null, events, venueId: null })).toBeNull();
  });

  it("falls back to the target when the venue's events have nobody on their lists", () => {
    const empty = [event("Reception", "hall", 0)];
    expect(venueHeadcount({ target: 100, events: empty, venueId: "hall" })).toEqual({
      source: "target",
      count: 100,
    });
  });

  it("uses an event's list even when there is no target", () => {
    expect(venueHeadcount({ target: null, events, venueId: "cafe" })).toMatchObject({
      source: "event",
      count: 30,
    });
  });

  it("checks nothing with neither a list nor a target, and a target of zero is none", () => {
    expect(venueHeadcount({ target: null, events: [], venueId: "hall" })).toBeNull();
    expect(venueHeadcount({ target: 0, events: [], venueId: "hall" })).toBeNull();
  });
});

describe("headcountPhrase", () => {
  it("names the event's list and its count, or the target", () => {
    expect(headcountPhrase({ source: "event", count: 126, eventName: "Reception" })).toBe(
      "the guest list for Reception: 126 guests",
    );
    expect(headcountPhrase({ source: "event", count: 1, eventName: "Brunch" })).toBe(
      "the guest list for Brunch: 1 guest",
    );
    expect(headcountPhrase({ source: "target", count: 120 })).toBe("your guest target: 120 guests");
  });
});

describe("listFits", () => {
  const lists = [list("Under 100", 84), list("Everyone", 140), list("Family", 40)];

  it("keeps the order given", () => {
    const fits = listFits({ seatedCapacity: 100 }, lists);
    expect(fits.map((f) => f.name)).toEqual(["Under 100", "Everyone", "Family"]);
  });

  it("says fits, with room to spare, or short by how many", () => {
    const fits = listFits({ seatedCapacity: 100 }, lists);
    expect(fits[0]?.fit).toMatchObject({ state: "fits", spare: 16 });
    expect(fits[1]?.fit).toMatchObject({ state: "short", shortBy: 40 });
    expect(fits[2]?.fit).toMatchObject({ state: "fits", spare: 60 });
  });

  it("counts exactly full as fitting, and one over as short by one", () => {
    expect(listFits({ seatedCapacity: 84 }, [list("A", 84)])[0]?.fit).toMatchObject({
      state: "fits",
      spare: 0,
    });
    expect(listFits({ seatedCapacity: 83 }, [list("A", 84)])[0]?.fit).toMatchObject({
      state: "short",
      shortBy: 1,
    });
  });

  it("uses the lower of the seats and the guest limit", () => {
    const fits = listFits({ seatedCapacity: 150, maxGuests: 80 }, [list("A", 84)]);
    expect(fits[0]?.fit).toMatchObject({ state: "short", capacity: 80, shortBy: 4 });
  });

  it("never reads an unknown capacity as fitting", () => {
    const fits = listFits({ seatedCapacity: null, maxGuests: null }, lists);
    expect(fits.every((f) => f.fit.state === "unknown")).toBe(true);
    expect(fits[0]?.fit).toEqual({ state: "unknown", reason: "no_capacity" });
  });

  it("has no count to compare for a list with nobody on it", () => {
    const fits = listFits({ seatedCapacity: 100 }, [list("Empty", 0)]);
    expect(fits[0]?.fit).toEqual({ state: "unknown", reason: "no_count" });
  });

  it("is empty for no lists", () => {
    expect(listFits({ seatedCapacity: 100 }, [])).toEqual([]);
  });
});

describe("listFitSentence", () => {
  it("reads each state in the couple's words", () => {
    expect(listFitSentence({ state: "fits", capacity: 100, planning: 84, spare: 16 })).toBe(
      "Fits, 16 to spare",
    );
    expect(listFitSentence({ state: "fits", capacity: 84, planning: 84, spare: 0 })).toBe(
      "Fits exactly",
    );
    expect(listFitSentence({ state: "short", capacity: 100, planning: 140, shortBy: 40 })).toBe(
      "Too small by 40",
    );
    expect(listFitSentence({ state: "unknown", reason: "no_capacity" })).toBe(
      "No capacity entered",
    );
    expect(listFitSentence({ state: "unknown", reason: "no_count" })).toBe(
      "No guests on this list yet",
    );
  });
});

describe("venueListGroups", () => {
  const tiers = [
    { tier: "must", label: "Must invite", guests: 84 },
    { tier: "want", label: "+ Would like", guests: 126 },
  ];

  it("lists events with people on them, marks those held here, then the priority levels", () => {
    const groups = venueListGroups(
      { id: "hall", seatedCapacity: 100 },
      {
        events: [
          event("Ceremony", "hall", 90),
          event("Brunch", "cafe", 0),
          event("Golf", null, 12),
        ],
        tiers,
      },
    );
    expect(groups.events.map((e) => [e.name, e.here, e.fit.state])).toEqual([
      ["Ceremony", true, "fits"],
      ["Golf", false, "fits"],
    ]);
    expect(groups.levels.map((l) => [l.name, l.guests, listFitSentence(l.fit)])).toEqual([
      ["Must invite", 84, "Fits, 16 to spare"],
      ["+ Would like", 126, "Too small by 26"],
    ]);
  });

  it("shows no levels while nobody has a priority, and never reads unknown capacity as fitting", () => {
    const groups = venueListGroups(
      { id: "hall", seatedCapacity: null, maxGuests: null },
      {
        events: [event("Reception", "hall", 50)],
        tiers: [{ tier: "none", label: "No priority set", guests: 50 }],
      },
    );
    expect(groups.levels).toEqual([]);
    expect(groups.events[0]?.fit).toEqual({ state: "unknown", reason: "no_capacity" });
  });
});
