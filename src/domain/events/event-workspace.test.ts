import { describe, expect, it } from "vitest";
import {
  activeToolLabel,
  eventConflicts,
  eventDetailsSummary,
  eventToolHref,
  switchEventHref,
  switchFallbackNote,
  type EventTool,
} from "./event-workspace";

const tools: EventTool[] = [
  { segment: "", label: "Venue" },
  { segment: "guests", label: "Guests" },
  { segment: "seating", label: "Seating" },
];
const base = "/app/w1";
const back = "checklist?about=event&layout=table#task-0b9e7a3c-1f5a-4c43-9d6e-1f2b3c4d5e6f";

describe("eventToolHref", () => {
  it("links the venue to the event itself and other tools to their child route", () => {
    expect(eventToolHref(`${base}/plan/events/e1`, "", null)).toBe(`${base}/plan/events/e1`);
    expect(eventToolHref(`${base}/plan/events/e1`, "seating", null)).toBe(
      `${base}/plan/events/e1/seating`,
    );
  });

  it("carries a planning-list back, cleaned, and drops anything else", () => {
    const href = eventToolHref(`${base}/plan/events/e1`, "meals", back);
    expect(href.startsWith(`${base}/plan/events/e1/meals?back=`)).toBe(true);
    expect(new URL(href, "http://x").searchParams.get("back")).toBe(back);
    expect(eventToolHref(`${base}/plan/events/e1`, "meals", "https://evil.test")).toBe(
      `${base}/plan/events/e1/meals`,
    );
  });
});

describe("switchEventHref", () => {
  it("keeps the open tool for another event", () => {
    expect(switchEventHref({ base, eventId: "e2", segment: "seating", tools, back: null })).toEqual(
      { href: `${base}/plan/events/e2/seating`, kept: true },
    );
  });

  it("falls back to Venue when the open tool isn't one the member can pick", () => {
    expect(
      switchEventHref({ base, eventId: "e2", segment: "shuttles", tools, back: "attention" }),
    ).toEqual({ href: `${base}/plan/events/e2?back=attention`, kept: false });
    expect(switchFallbackNote(tools, "shuttles")).toBe(
      "Shuttles isn't one of your tools, so other events open on Venue.",
    );
    expect(switchFallbackNote(tools, "seating")).toBeNull();
  });
});

describe("activeToolLabel", () => {
  it("names the open tool even when it isn't in the member's list", () => {
    expect(activeToolLabel(tools, "seating")).toBe("Seating");
    expect(activeToolLabel(tools, "shuttles")).toBe("Shuttles");
    expect(activeToolLabel(tools, "")).toBe("Venue");
  });
});

describe("eventConflicts", () => {
  it("lists a short room and a removed venue or space; unknown says nothing", () => {
    expect(
      eventConflicts({
        fit: { state: "short", capacity: 80, planning: 95, shortBy: 15 },
        staleVenue: true,
        staleSpace: true,
      }),
    ).toEqual([
      "Short by 15: planning for 95, room for 80",
      "The venue is no longer in your saved venues",
    ]);
    expect(
      eventConflicts({
        fit: { state: "fits", capacity: 100, planning: 3, spare: 97 },
        staleVenue: false,
        staleSpace: true,
      }),
    ).toEqual(["The space is no longer at this venue"]);
    expect(
      eventConflicts({
        fit: { state: "unknown", reason: "no_capacity" },
        staleVenue: false,
        staleSpace: false,
      }),
    ).toEqual([]);
  });
});

describe("eventDetailsSummary", () => {
  it("names the place, whether it's tentative, and open to-dos", () => {
    expect(
      eventDetailsSummary({ venue: "Old Barn", space: "Loft", tentative: true, openTodos: 2 }),
    ).toBe("Old Barn · Loft (tentative) · 2 open to-dos");
    expect(
      eventDetailsSummary({ venue: "Old Barn", space: null, tentative: false, openTodos: 1 }),
    ).toBe("Old Barn · 1 open to-do");
  });

  it("says a missing venue plainly", () => {
    expect(eventDetailsSummary({ venue: null, space: null, tentative: false, openTodos: 0 })).toBe(
      "No venue yet",
    );
  });
});
