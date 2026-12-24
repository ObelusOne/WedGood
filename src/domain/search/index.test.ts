import { describe, expect, it } from "vitest";
import {
  RECENT_LIMIT,
  addRecent,
  containsPattern,
  groupResults,
  isRememberable,
  matchRank,
  normalizeSearchQuery,
  parseRecents,
  rankResults,
  searchableKinds,
  type SearchResult,
} from "./index";

const base = "/app/11111111-1111-4111-8111-111111111111";
const r = (kind: SearchResult["kind"], id: string, title: string): SearchResult => ({
  kind,
  id,
  title,
  href: `${base}/x/${id}`,
});

describe("normalizeSearchQuery", () => {
  it("trims, collapses whitespace and caps the length", () => {
    expect(normalizeSearchQuery("  rose   garden ")).toBe("rose garden");
    expect(normalizeSearchQuery("a".repeat(200))).toHaveLength(80);
  });
  it("is null under two characters", () => {
    expect(normalizeSearchQuery("")).toBeNull();
    expect(normalizeSearchQuery(" a ")).toBeNull();
    expect(normalizeSearchQuery("ab")).toBe("ab");
  });
  it("drops the database's wildcard and control characters", () => {
    expect(normalizeSearchQuery("a*b")).toBe("a b");
    expect(normalizeSearchQuery("a\u0000\nb")).toBe("a b");
    expect(normalizeSearchQuery("**")).toBeNull();
  });
});

describe("containsPattern", () => {
  it("takes LIKE characters literally", () => {
    expect(containsPattern("50%_off")).toBe("%50\\%\\_off%");
    expect(containsPattern("a\\b")).toBe("%a\\\\b%");
    expect(containsPattern("rose")).toBe("%rose%");
  });
});

describe("matchRank", () => {
  it("ranks prefix, then word start, then contains", () => {
    expect(matchRank("Rose Garden", "ro")).toBe(0);
    expect(matchRank("The Rose Garden", "ro")).toBe(1);
    expect(matchRank("Primrose", "ro")).toBe(2);
    expect(matchRank("Primrose", "zz")).toBeNull();
  });
  it("ignores case and accents", () => {
    expect(matchRank("José Álvarez", "jose")).toBe(0);
    expect(matchRank("Cafe del Mar", "CAFÉ")).toBe(0);
  });
  it("treats a hyphen or apostrophe as a word start", () => {
    expect(matchRank("Rock-and-Roll Band", "and")).toBe(1);
    expect(matchRank("O'Brien Farm", "brien")).toBe(1);
  });
});

describe("rankResults", () => {
  const list = [
    r("vendor", "3", "Primrose Florals"),
    r("vendor", "2", "The Rose Studio"),
    r("vendor", "1", "Rose & Co"),
    r("vendor", "4", "Unrelated"),
  ];
  it("orders by match quality, drops non-matches and cuts to the limit", () => {
    expect(rankResults(list, "rose").map((x) => x.id)).toEqual(["1", "2", "3"]);
    expect(rankResults(list, "rose", 2).map((x) => x.id)).toEqual(["1", "2"]);
  });
  it("is stable: equal titles fall back to id", () => {
    const same = [r("task", "b", "Book"), r("task", "a", "Book")];
    expect(rankResults(same, "bo").map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("groupResults and searchableKinds", () => {
  it("groups in the listed order and omits empty kinds", () => {
    const groups = groupResults([
      r("guest", "g", "Ada"),
      r("venue", "v", "Hall"),
      r("venue", "w", "Barn"),
    ]);
    expect(groups.map((g) => [g.kind, g.label, g.results.length])).toEqual([
      ["venue", "Venues", 2],
      ["guest", "Guests", 1],
    ]);
  });
  it("offers guests, households and events only with guest access", () => {
    expect(searchableKinds({ guests: false })).toEqual(["venue", "vendor", "booking", "task"]);
    expect(searchableKinds({ guests: true })).toContain("household");
    expect(searchableKinds({ guests: true })).toContain("event");
  });
});

describe("recent items", () => {
  it("never remembers guests or households", () => {
    expect(isRememberable("guest")).toBe(false);
    expect(isRememberable("household")).toBe(false);
    expect(addRecent([], r("guest", "g", "Ada Lovelace"))).toEqual([]);
    expect(isRememberable("vendor")).toBe(true);
  });
  it("puts the newest first, once, up to the limit", () => {
    let list: SearchResult[] = [];
    for (let i = 0; i < 9; i++) list = addRecent(list, r("task", String(i), `Task ${i}`));
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]?.id).toBe("8");
    list = addRecent(list, r("task", "5", "Task 5"));
    expect(list.map((x) => x.id)).toEqual(["5", "8", "7", "6", "4", "3"]);
  });
  it("reads only well-formed items that stay inside this workspace", () => {
    const good = r("venue", "v1", "The Barn");
    const raw = JSON.stringify([
      good,
      { ...good, id: "v1" }, // duplicate
      r("guest", "g1", "Ada"), // not rememberable
      { kind: "venue", id: "v2", title: "Elsewhere", href: "/app/other/venues/v2" },
      { kind: "venue", id: "v3", title: "Off site", href: "https://evil.example/x" },
      { kind: "venue", id: "v4", title: "Sneaky", href: `${base}//evil.example` },
      { kind: "nope", id: "v5", title: "x", href: `${base}/x` },
      { kind: "venue", id: 7, title: "x", href: `${base}/x` },
      "text",
      null,
    ]);
    expect(parseRecents(raw, base)).toEqual([good]);
  });
  it("is empty for missing, broken or non-list storage", () => {
    expect(parseRecents(null, base)).toEqual([]);
    expect(parseRecents("{", base)).toEqual([]);
    expect(parseRecents('{"a":1}', base)).toEqual([]);
  });
});
