import { describe, expect, it } from "vitest";
import {
  bulkPayload,
  checkBulkReason,
  describeGuestBulkAction,
  guestBulkResultMessage,
  parseGuestBulkAction,
  planGuestBulk,
  type GuestBulkItem,
} from "./bulk";

const g = (over: Partial<GuestBulkItem> & { id: string }): GuestBulkItem => ({
  name: over.id,
  version: 1,
  householdName: null,
  ageGroup: null,
  tags: [],
  ...over,
});
const ids = (list: readonly GuestBulkItem[]) => list.map((i) => i.id);
const MEAL = "11111111-1111-4111-8111-111111111111";
const OLD_MEAL = "22222222-2222-4222-8222-222222222222";

describe("parseGuestBulkAction", () => {
  it("reads each action and refuses malformed values", () => {
    expect(parseGuestBulkAction("household", "  The   Parkers ")).toEqual({
      type: "household",
      name: "The Parkers",
    });
    expect(parseGuestBulkAction("household", "")).toEqual({ type: "household", name: null });
    expect(parseGuestBulkAction("household", "x".repeat(121))).toBeNull();
    expect(parseGuestBulkAction("age", "child")).toEqual({ type: "age", age: "child" });
    expect(parseGuestBulkAction("age", "")).toEqual({ type: "age", age: null });
    expect(parseGuestBulkAction("age", "teen")).toBeNull();
    expect(parseGuestBulkAction("tag_add", "Family")).toEqual({ type: "tag_add", tag: "Family" });
    expect(parseGuestBulkAction("tag_add", "a,b")).toBeNull();
    expect(parseGuestBulkAction("tag_add", "")).toBeNull();
    expect(parseGuestBulkAction("tag_remove", "x".repeat(31))).toBeNull();
    expect(parseGuestBulkAction("remove", "anything")).toEqual({ type: "remove" });
    expect(parseGuestBulkAction("reply", "declined")).toEqual({
      type: "reply",
      status: "declined",
    });
    expect(parseGuestBulkAction("reply", "maybe")).toBeNull();
    expect(parseGuestBulkAction("meal", MEAL.toUpperCase())).toEqual({
      type: "meal",
      mealOptionId: MEAL,
    });
    expect(parseGuestBulkAction("meal", "")).toEqual({ type: "meal", mealOptionId: null });
    expect(parseGuestBulkAction("meal", "fish")).toBeNull();
    expect(parseGuestBulkAction("delete", "")).toBeNull();
  });
});

describe("checkBulkReason", () => {
  it("needs 1 to 200 characters after tidying spaces", () => {
    expect(checkBulkReason("  told   us  ")).toEqual({ ok: true, reason: "told us" });
    expect(checkBulkReason("   ").ok).toBe(false);
    expect(checkBulkReason(null).ok).toBe(false);
    expect(checkBulkReason("x".repeat(200)).ok).toBe(true);
    expect(checkBulkReason("x".repeat(201)).ok).toBe(false);
  });
});

describe("planGuestBulk", () => {
  it("household: same name ignoring case is unchanged; none takes people out", () => {
    const items = [
      g({ id: "a", householdName: "The Parkers" }),
      g({ id: "b", householdName: "the parkers" }),
      g({ id: "c", householdName: "Lees" }),
      g({ id: "d" }),
    ];
    const move = planGuestBulk(items, { type: "household", name: "The Parkers" });
    expect(ids(move.change)).toEqual(["c", "d"]);
    expect(ids(move.unchanged)).toEqual(["a", "b"]);
    const out = planGuestBulk(items, { type: "household", name: null });
    expect(ids(out.change)).toEqual(["a", "b", "c"]);
    expect(ids(out.unchanged)).toEqual(["d"]);
  });

  it("age: unchanged when already set", () => {
    const plan = planGuestBulk([g({ id: "a", ageGroup: "child" }), g({ id: "b" })], {
      type: "age",
      age: "child",
    });
    expect(ids(plan.change)).toEqual(["b"]);
    expect(ids(plan.unchanged)).toEqual(["a"]);
  });

  it("tags: matched ignoring case, and a guest with 10 tags is skipped on add", () => {
    const full = g({ id: "full", tags: Array.from({ length: 10 }, (_, i) => `t${i}`) });
    const items = [g({ id: "has", tags: ["family"] }), g({ id: "none" }), full];
    const add = planGuestBulk(items, { type: "tag_add", tag: "Family" });
    expect(ids(add.change)).toEqual(["none"]);
    expect(ids(add.unchanged)).toEqual(["has"]);
    expect(add.skipped.map((s) => s.item.id)).toEqual(["full"]);
    expect(add.skipped[0]?.reason).toMatch(/10 tags/);
    const remove = planGuestBulk(items, { type: "tag_remove", tag: "FAMILY" });
    expect(ids(remove.change)).toEqual(["has"]);
    expect(ids(remove.unchanged)).toEqual(["none", "full"]);
  });

  it("remove changes everyone given", () => {
    expect(ids(planGuestBulk([g({ id: "a" }), g({ id: "b" })], { type: "remove" }).change)).toEqual(
      ["a", "b"],
    );
  });

  it("reply: not invited is skipped, the same status is unchanged", () => {
    const items = [
      g({ id: "out", reply: null }),
      g({ id: "yes", reply: { status: "accepted", mealOptionId: MEAL } }),
      g({ id: "wait", reply: { status: "pending", mealOptionId: null } }),
    ];
    const plan = planGuestBulk(items, { type: "reply", status: "declined" });
    expect(ids(plan.change)).toEqual(["yes", "wait"]);
    expect(plan.skipped.map((s) => [s.item.id, s.reason])).toEqual([
      ["out", "Not invited to this event."],
    ]);
    const same = planGuestBulk(items, { type: "reply", status: "pending" });
    expect(ids(same.unchanged)).toEqual(["wait"]);
  });

  it("meal: only for attending guests, and never a withdrawn option", () => {
    const items = [
      g({ id: "out", reply: null }),
      g({ id: "wait", reply: { status: "pending", mealOptionId: null } }),
      g({ id: "no", reply: { status: "declined", mealOptionId: null } }),
      g({ id: "same", reply: { status: "accepted", mealOptionId: MEAL } }),
      g({ id: "other", reply: { status: "accepted", mealOptionId: OLD_MEAL } }),
      g({ id: "none", reply: { status: "accepted", mealOptionId: null } }),
    ];
    const plan = planGuestBulk(items, { type: "meal", mealOptionId: MEAL }, new Set([MEAL]));
    expect(ids(plan.change)).toEqual(["other", "none"]);
    expect(ids(plan.unchanged)).toEqual(["same"]);
    expect(plan.skipped.map((s) => s.item.id)).toEqual(["out", "wait", "no"]);
    const withdrawn = planGuestBulk(items, { type: "meal", mealOptionId: MEAL }, new Set());
    expect(ids(withdrawn.change)).toEqual([]);
    expect(withdrawn.skipped.map((s) => s.item.id)).toContain("other");
    const clear = planGuestBulk(items, { type: "meal", mealOptionId: null });
    expect(ids(clear.change)).toEqual(["same", "other"]);
    expect(ids(clear.unchanged)).toEqual(["none"]);
  });
});

describe("messages and payload", () => {
  it("describes the action and the result", () => {
    expect(describeGuestBulkAction({ type: "household", name: "Lees" })).toBe("Move to Lees");
    expect(describeGuestBulkAction({ type: "reply", status: "accepted" })).toBe(
      "Mark as attending",
    );
    expect(describeGuestBulkAction({ type: "meal", mealOptionId: MEAL }, () => "Fish")).toBe(
      "Set meal to Fish",
    );
    expect(
      guestBulkResultMessage(
        { type: "tag_add", tag: "Family" },
        { changed: 3, unchanged: 1, skipped: 2 },
      ),
    ).toBe("Added the tag Family to 3 guests. 1 already matched, 2 skipped.");
    expect(
      guestBulkResultMessage({ type: "remove" }, { changed: 0, unchanged: 2, skipped: 0 }),
    ).toBe("Nothing needed changing. 2 already matched.");
  });

  it("sends what was seen only for reply and meal", () => {
    const items = [
      g({ id: "a", version: 3, reply: { status: "accepted", mealOptionId: MEAL } }),
      g({ id: "b", version: 2, reply: null }),
    ];
    expect(bulkPayload(items, "age")).toEqual([
      { id: "a", version: 3 },
      { id: "b", version: 2 },
    ]);
    expect(bulkPayload(items, "meal")).toEqual([
      { id: "a", version: 3, status: "accepted", meal: MEAL },
      { id: "b", version: 2, status: null, meal: null },
    ]);
  });
});
