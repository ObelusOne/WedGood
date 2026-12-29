import { describe, expect, it } from "vitest";
import { columnSettings, isColumnPage, parseColumnCookie, serializeColumns } from "./columns";

const columns = [
  { key: "priority", label: "Priority" },
  { key: "side", label: "Side" },
  { key: "email", label: "Email", defaultHidden: true },
  { key: "phone", label: "Phone", defaultHidden: true },
];
const shown = (s: ReturnType<typeof columnSettings>) =>
  s.choices.filter((c) => c.shown).map((c) => c.key);

describe("parseColumnCookie and serializeColumns", () => {
  it("reads keys, drops malformed and repeated ones, and round-trips", () => {
    expect(parseColumnCookie("email, side,side,bad key,<x>")).toEqual(["email", "side"]);
    expect(parseColumnCookie(serializeColumns(["side", "email"]))).toEqual(["side", "email"]);
    expect(parseColumnCookie(undefined)).toBeNull();
    expect(parseColumnCookie("")).toBeNull();
    expect(parseColumnCookie(",,")).toBeNull();
  });
  it("keeps a choice of no columns apart from no choice", () => {
    expect(serializeColumns([])).toBe("-");
    expect(parseColumnCookie("-")).toEqual([]);
  });
});

describe("columnSettings", () => {
  it("uses the page's defaults with no saved choice", () => {
    const s = columnSettings(columns, null);
    expect(shown(s)).toEqual(["priority", "side"]);
    expect([...s.hidden]).toEqual(["email", "phone"]);
    expect(s.customized).toBe(false);
  });
  it("shows exactly the saved columns, in the page's order, ignoring stale keys", () => {
    const s = columnSettings(columns, ["phone", "gone", "priority"]);
    expect(shown(s)).toEqual(["priority", "phone"]);
    expect(s.customized).toBe(true);
  });
  it("treats a choice naming only stale keys as no choice, and an empty one as none", () => {
    expect(shown(columnSettings(columns, ["gone"]))).toEqual(["priority", "side"]);
    expect(shown(columnSettings(columns, []))).toEqual([]);
  });
  it("a saved choice equal to the defaults is not customized", () => {
    expect(columnSettings(columns, ["side", "priority"]).customized).toBe(false);
  });
});

describe("pages", () => {
  it("knows its pages", () => {
    expect(isColumnPage("guests")).toBe(true);
    expect(isColumnPage("../x")).toBe(false);
  });
});
