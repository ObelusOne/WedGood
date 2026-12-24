import { describe, expect, it } from "vitest";
import { QUICK_ADD_MESSAGES, parseQuickAdd, quickAddInput } from "./quick-add";

const ok = (time: string, title: string) => ({ ok: true, time, title });

describe("parseQuickAdd: 12-hour times", () => {
  it.each([
    ["4:30 PM Ceremony", "16:30", "Ceremony"],
    ["4:30pm Ceremony", "16:30", "Ceremony"],
    ["4:30 p.m. Ceremony", "16:30", "Ceremony"],
    ["4 PM Ceremony", "16:00", "Ceremony"],
    ["4pm Ceremony", "16:00", "Ceremony"],
    ["9:15 am Hair and makeup", "09:15", "Hair and makeup"],
    ["12 AM Last dance", "00:00", "Last dance"],
    ["12:15 PM Lunch", "12:15", "Lunch"],
    ["11:59 PM Sparkler exit", "23:59", "Sparkler exit"],
  ])("%s", (line, time, title) => {
    expect(parseQuickAdd(line)).toEqual(ok(time, title));
  });
});

describe("parseQuickAdd: 24-hour times", () => {
  it.each([
    ["16:30 Ceremony", "16:30", "Ceremony"],
    ["00:15 Shuttle back", "00:15", "Shuttle back"],
    ["09:00 Photos", "09:00", "Photos"],
    ["0:30 After party ends", "00:30", "After party ends"],
    ["23:00 Fireworks", "23:00", "Fireworks"],
  ])("%s", (line, time, title) => {
    expect(parseQuickAdd(line)).toEqual(ok(time, title));
  });
});

describe("parseQuickAdd: words, separators and a time at the end", () => {
  it.each([
    ["noon Brunch", "12:00", "Brunch"],
    ["Midnight snack at midnight", "00:00", "Midnight snack"],
    ["4:30 PM – Ceremony", "16:30", "Ceremony"],
    ["4:30 PM: Ceremony", "16:30", "Ceremony"],
    ["  4:30   PM    Ceremony  ", "16:30", "Ceremony"],
    ["Ceremony at 4:30 PM", "16:30", "Ceremony"],
    ["Ceremony 16:30", "16:30", "Ceremony"],
    ["Ceremony @ 4pm", "16:00", "Ceremony"],
    ["Toast 2 at 7:15 PM", "19:15", "Toast 2"],
  ])("%s", (line, time, title) => {
    expect(parseQuickAdd(line)).toEqual(ok(time, title));
  });

  it("keeps a number inside the title", () => {
    expect(parseQuickAdd("7 PM Table 12 toasts")).toEqual(ok("19:00", "Table 12 toasts"));
  });
});

describe("parseQuickAdd: refuses rather than guesses", () => {
  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["Ceremony", "missing-time"],
    ["Table 4", "missing-time"],
    ["4 Ceremony", "missing-time"],
    ["4:30 PM", "missing-title"],
    ["4:30 PM –", "missing-title"],
    ["4:30 Ceremony", "needs-meridiem"],
    ["11:00 Brunch", "needs-meridiem"],
    ["12:30 Lunch", "needs-meridiem"],
    ["Ceremony at 4:30", "needs-meridiem"],
    ["4:30 a reception", "needs-meridiem"],
    ["13 PM Dinner", "bad-time"],
    ["0 AM Dinner", "bad-time"],
    ["24:00 Dinner", "bad-time"],
    ["4:75 PM Dinner", "bad-time"],
  ])("%j is %s", (line, error) => {
    const result = parseQuickAdd(line);
    expect(result).toMatchObject({ ok: false, error });
    if (!result.ok) expect(result.message).toBe(QUICK_ADD_MESSAGES[result.error]);
  });
});

describe("quickAddInput: the event's zone and clock changes", () => {
  it("reads the time in the event's zone", () => {
    const result = quickAddInput("4:30 PM Ceremony", "2027-06-12", "America/New_York");
    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.value.title).toBe("Ceremony");
      expect(result.value.startsAt).toBe("2027-06-12T20:30:00.000Z");
      expect(result.value.endsAt).toBeNull();
      expect(result.value.status).toBe("scheduled");
    }
  });

  it("gives the same wall time a different instant in another zone", () => {
    const result = quickAddInput("4:30 PM Ceremony", "2027-06-12", "America/Los_Angeles");
    expect(result.ok && result.value.startsAt).toBe("2027-06-12T23:30:00.000Z");
  });

  it("refuses a time skipped when clocks move forward", () => {
    const result = quickAddInput("2:30 AM Gap", "2027-03-14", "America/New_York");
    expect(result).toEqual({
      ok: false,
      field: "line",
      message: expect.stringMatching(/doesn't exist on this date/),
    });
  });

  it("refuses a time repeated when clocks move back", () => {
    const result = quickAddInput("1:30 AM Repeat", "2027-11-07", "America/New_York");
    expect(result).toEqual({
      ok: false,
      field: "line",
      message: expect.stringMatching(/happens twice/),
    });
  });

  it("asks for a date when the agenda has none", () => {
    expect(quickAddInput("4:30 PM Ceremony", "", "America/New_York")).toEqual({
      ok: false,
      field: "date",
      message: "Choose a date.",
    });
  });

  it("reports a missing time before anything else", () => {
    expect(quickAddInput("Ceremony", "", "America/New_York")).toMatchObject({
      ok: false,
      field: "line",
    });
  });

  it("keeps the full form's title limit", () => {
    const result = quickAddInput(`4 PM ${"x".repeat(161)}`, "2027-06-12", "America/New_York");
    expect(result).toMatchObject({
      ok: false,
      field: "line",
      message: expect.stringMatching(/160/),
    });
  });
});
