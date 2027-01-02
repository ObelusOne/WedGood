import { describe, expect, it } from "vitest";
import {
  checklistQuery,
  cleanPlanBack,
  originMenuPath,
  planBack,
  planReturn,
  withBack,
} from "./return-path";

const task = "task-0b6c1a52-8f0e-4c55-9c39-6f7d7d1c2a10";
const comment = "comment-0b6c1a52-8f0e-4c55-9c39-6f7d7d1c2a12";
const venue = "candidate:0b6c1a52-8f0e-4c55-9c39-6f7d7d1c2a11";

describe("checklist return path", () => {
  it("keeps only the checklist's own parameters, in order", () => {
    expect(
      checklistQuery({
        dir: "desc",
        sort: "due",
        about: venue,
        layout: "table",
        q: "x",
        back: "y",
      }),
    ).toBe(`about=${encodeURIComponent(venue)}&layout=table&sort=due&dir=desc`);
    expect(checklistQuery({ about: "x".repeat(121) })).toBe("");
    expect(checklistQuery({ about: ["a", "b"] })).toBe("");
  });

  it("returns to the same filter and row", () => {
    const back = planBack("checklist", checklistQuery({ about: venue, layout: "list" }), task);
    expect(planReturn(back)).toEqual({
      path: `plan?about=${encodeURIComponent(venue)}&layout=list#${task}`,
      label: "Checklist",
    });
    expect(planReturn("checklist")).toEqual({ path: "plan", label: "Checklist" });
  });

  it("returns to Needs attention on the item, without any query", () => {
    const back = planBack("attention", "about=x", "attention-payment_due:abc");
    expect(back).toBe("attention#attention-payment_due:abc");
    expect(planReturn("attention?about=x#attention-payment_due:abc")).toEqual({
      path: "plan/attention#attention-payment_due:abc",
      label: "Needs attention",
    });
  });

  it("returns to Shared with you on the comment, without any query", () => {
    const back = planBack("shared", "about=x", comment);
    expect(back).toBe(`shared#${comment}`);
    expect(planReturn(`shared?about=x#${comment}`)).toEqual({
      path: `shared#${comment}`,
      label: "Shared with you",
    });
    expect(planReturn("shared")).toEqual({ path: "shared", label: "Shared with you" });
    expect(cleanPlanBack(`shared?q=x#${comment}`)).toBe(`shared#${comment}`);
  });

  it("drops an anchor that does not belong to the list", () => {
    expect(planReturn(`shared#${task}`)).toEqual({ path: "shared", label: "Shared with you" });
    expect(planReturn(`checklist#${comment}`)).toEqual({ path: "plan", label: "Checklist" });
    expect(planReturn("shared#comment-<script>")).toEqual({
      path: "shared",
      label: "Shared with you",
    });
  });

  it("refuses anything else, and drops a malformed anchor or parameter", () => {
    for (const bad of [
      undefined,
      null,
      "",
      "venues",
      "https://evil.test",
      "//evil.test",
      "../plan",
    ])
      expect(planReturn(bad)).toBeNull();
    expect(planReturn("checklist?next=https://evil.test#javascript:alert(1)")).toEqual({
      path: "plan",
      label: "Checklist",
    });
    expect(planBack("checklist", "", "attention-x")).toBe("checklist");
  });

  it("adds back before a fragment and keeps an existing query", () => {
    expect(withBack("/app/w/discover/1", "checklist")).toBe("/app/w/discover/1?back=checklist");
    expect(withBack("/app/w/plan/events/1?tool=x#top", "checklist?about=a#task-1")).toBe(
      "/app/w/plan/events/1?tool=x&back=checklist%3Fabout%3Da%23task-1#top",
    );
  });

  it("cleans a value for carrying further", () => {
    const back = planBack("checklist", `about=${encodeURIComponent(venue)}`, task);
    expect(cleanPlanBack(back)).toBe(back);
    expect(cleanPlanBack(`${back.replace("#", "&q=x#")}`)).toBe(back);
    expect(cleanPlanBack("venues")).toBeNull();
  });
});

describe("returning to another section's page from an event (ADR-080)", () => {
  const event = "event-0b6c1a52-8f0e-4c55-9c39-6f7d7d1c2a13";

  it("returns to Seating, Meals, Budget and the Dashboard, without parameters or anchors", () => {
    for (const [origin, path, label] of [
      ["seating", "seating", "Seating"],
      ["meals", "plan/meals", "Meals"],
      ["budget", "plan/budget", "Budget"],
      ["dashboard", "guests/overview", "Dashboard"],
    ] as const) {
      expect(planReturn(`${origin}?layout=table#${task}`)).toEqual({ path, label });
      expect(planBack(origin, "layout=table", task)).toBe(origin);
      expect(cleanPlanBack(`${origin}?x=1`)).toBe(origin);
      expect(originMenuPath(origin)).toBe(path);
    }
  });

  it("returns to the same Invitations & replies tab, and only that parameter", () => {
    const back = planBack("invitations", `tab=${event}&q=x`);
    expect(back).toBe(`invitations?tab=${event}`);
    expect(planReturn(back)).toEqual({
      path: `guests/invitations?tab=${event}`,
      label: "Invitations & replies",
    });
    expect(cleanPlanBack(`${back}&about=x#${comment}`)).toBe(back);
    expect(originMenuPath(back)).toBe("guests/invitations");
    expect(planReturn("invitations")).toEqual({
      path: "guests/invitations",
      label: "Invitations & replies",
    });
  });

  it("keeps the menu on the route for the planning lists and anything unknown", () => {
    for (const back of ["checklist", "attention", "shared", "venues", "", null, undefined])
      expect(originMenuPath(back)).toBeNull();
    expect(planReturn("seating/../plan")).toBeNull();
  });
});
