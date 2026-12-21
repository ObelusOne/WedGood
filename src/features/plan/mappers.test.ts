import { describe, expect, it } from "vitest";
import type { TaskRecord } from "@/server/plan/queries";
import { addedOn, toSummary } from "./mappers";

describe("addedOn (RF-01D)", () => {
  it("reads the day in the wedding's zone, not the server's", () => {
    // 03:30 UTC on Jan 10 is still Jan 9 on the US east coast and already Jan 10 in Sydney.
    const at = "2027-01-10T03:30:00.000Z";
    expect(addedOn(at, "America/New_York")).toBe("2027-01-09");
    expect(addedOn(at, "Australia/Sydney")).toBe("2027-01-10");
    expect(addedOn(at, "UTC")).toBe("2027-01-10");
  });

  it("is null when the instant can't be read, so nothing is hidden by guessing", () => {
    expect(addedOn("not a date", "UTC")).toBeNull();
  });

  it("turns a task into a summary that carries its kind and added day", () => {
    const record = {
      id: "t1",
      title: "Visit venues",
      status: "open",
      dueDate: "2026-06-01",
      dateKind: "relative",
      sortOrder: 4,
      createdAt: "2027-01-10T15:00:00.000Z",
    } as TaskRecord;
    expect(toSummary(record, "America/New_York")).toEqual({
      id: "t1",
      title: "Visit venues",
      status: "open",
      dueDate: "2026-06-01",
      order: 4,
      dateKind: "relative",
      addedOn: "2027-01-10",
    });
  });
});
