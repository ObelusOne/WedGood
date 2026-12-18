import { describe, expect, it } from "vitest";
import { CHECKLIST_TEMPLATE } from "./templates";
import { TASK_TOOLS, looksDoneReason, taskHint, type ProgressFacts } from "./signals";

const none: ProgressFacts = {
  hasDate: false,
  hasBudgetTarget: false,
  guests: { onList: 0, invited: 0, replied: 0 },
  decided: new Set(),
  booked: new Set(),
  foodSettled: false,
};

describe("task tools", () => {
  it("only names keys that exist in the checklist template", () => {
    const keys = new Set(CHECKLIST_TEMPLATE.map((t) => t.key));
    for (const key of Object.keys(TASK_TOOLS)) expect(keys, key).toContain(key);
  });
});

describe("looksDoneReason", () => {
  it("says nothing when the data doesn't show progress", () => {
    for (const t of CHECKLIST_TEMPLATE) expect(looksDoneReason(t.key, none), t.key).toBeNull();
  });

  it("reads the basics, the team and the guest list", () => {
    const f: ProgressFacts = {
      hasDate: true,
      hasBudgetTarget: true,
      guests: { onList: 40, invited: 40, replied: 40 },
      decided: new Set(["venue", "photographer", "music"]),
      booked: new Set(["venue"]),
      foodSettled: true,
    };
    expect(looksDoneReason("decide-budget", f)).toBe("Your budget target is set.");
    expect(looksDoneReason("choose-season-and-dates", f)).toBe("Your wedding date is set.");
    expect(looksDoneReason("book-venue", f)).toBe("Your venue is booked.");
    expect(looksDoneReason("book-venue", { ...f, booked: new Set() })).toBe(
      "You've chosen a venue.",
    );
    expect(looksDoneReason("shortlist-photographer", f)).toMatch(/photographer/);
    expect(looksDoneReason("shortlist-caterer", f)).toBe("Food is taken care of.");
    expect(looksDoneReason("book-music", f)).toBe("You've chosen your music.");
    expect(looksDoneReason("choose-officiant", f)).toBeNull();
    expect(looksDoneReason("send-invitations", f)).toBe("Invitations have gone out.");
    expect(looksDoneReason("rsvp-deadline", f)).toBe("Everyone invited has replied.");
    expect(
      looksDoneReason("rsvp-deadline", { ...f, guests: { onList: 40, invited: 40, replied: 39 } }),
    ).toBeNull();
  });

  it("never reads guest progress for someone who can't see guests", () => {
    const f = { ...none, guests: null };
    expect(looksDoneReason("draft-guest-list", f)).toBeNull();
    expect(looksDoneReason("send-invitations", f)).toBeNull();
  });
});

describe("taskHint", () => {
  const f = { ...none, hasDate: true };
  it("links a suggested open task to its tool and suggests completing it when it looks done", () => {
    expect(
      taskHint({ templateKey: "choose-season-and-dates", done: false, hintDismissed: false }, f),
    ).toEqual({
      tool: { label: "Add your date", path: "settings/event" },
      looksDone: "Your wedding date is set.",
    });
  });

  it("stays quiet once the couple says not yet, when done, and for their own tasks", () => {
    expect(
      taskHint({ templateKey: "choose-season-and-dates", done: false, hintDismissed: true }, f)
        .looksDone,
    ).toBeNull();
    expect(
      taskHint({ templateKey: "choose-season-and-dates", done: true, hintDismissed: false }, f),
    ).toEqual({ tool: null, looksDone: null });
    expect(taskHint({ templateKey: null, done: false, hintDismissed: false }, f)).toEqual({
      tool: null,
      looksDone: null,
    });
  });
});
