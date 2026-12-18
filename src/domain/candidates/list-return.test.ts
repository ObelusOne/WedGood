import { describe, expect, it } from "vitest";
import {
  candidateBack,
  candidateHref,
  candidateListQuery,
  candidateListReturn,
  cleanBack,
} from "./list-return";

const id = "11111111-2222-4333-8444-555555555555";

describe("candidate list return (RD-04A)", () => {
  it("keeps the list's own parameters in a fixed order and drops the rest", () => {
    expect(
      candidateListQuery({
        layout: "table",
        q: "garden",
        picked: "a,b",
        addVenue: "1",
        city: "Carmel",
        sort: "price",
        dir: "desc",
      }),
    ).toBe("q=garden&city=Carmel&layout=table&sort=price&dir=desc");
  });

  it("keeps the location check filter and the row spacing (RD-04B)", () => {
    expect(candidateListQuery({ spacing: "compact", review: "1", layout: "list" })).toBe(
      "review=1&layout=list&spacing=compact",
    );
  });

  it("drops arrays, blanks and over-long values", () => {
    expect(candidateListQuery({ q: ["a", "b"], stage: "  ", city: "x".repeat(121) })).toBe("");
  });

  it("builds the record link with back, or a plain link without", () => {
    expect(candidateHref("/app/w", id, candidateBack("venues", "q=garden"))).toBe(
      `/app/w/discover/${id}?back=venues%3Fq%3Dgarden`,
    );
    expect(candidateHref("/app/w", id, null)).toBe(`/app/w/discover/${id}`);
    expect(candidateBack("saved", "")).toBe("saved");
  });

  it("returns to the filtered list on the record's row", () => {
    expect(candidateListReturn("venues?q=garden&layout=grid", "venue", id)).toEqual({
      path: `discover/venues?q=garden&layout=grid#candidate-${id}`,
      label: "Venues",
    });
    expect(candidateListReturn("saved", "vendor", id)).toEqual({
      path: `discover#candidate-${id}`,
      label: "All saved",
    });
  });

  it("falls back to the record's own kind list for a missing or tampered back", () => {
    for (const back of [undefined, "", "https://evil.example", "../settings", "venues/../x"])
      expect(candidateListReturn(back, "vendor", id)).toEqual({
        path: "discover/vendors",
        label: "Vendors",
      });
    expect(candidateListReturn("venues?next=//evil.example&q=a", "venue", id).path).toBe(
      `discover/venues?q=a#candidate-${id}`,
    );
  });

  it("cleans back for carrying across sections", () => {
    expect(cleanBack("vendors?q=fern&evil=1")).toBe("vendors?q=fern");
    expect(cleanBack("elsewhere?q=1")).toBeNull();
    expect(cleanBack(undefined)).toBeNull();
  });
});
