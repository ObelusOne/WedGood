import { describe, expect, it } from "vitest";
import {
  LIST_VIEWS,
  ROW_SPACINGS,
  isListView,
  parseSpacing,
  parseViewDefault,
  queryHref,
  spacingHref,
  resolveView,
  viewHref,
  VIEW_DEFAULTS,
} from "./view";

describe("list views", () => {
  it("are offered as table, list, grid in that order", () => {
    expect(LIST_VIEWS).toEqual(["table", "list", "grid"]);
    expect(VIEW_DEFAULTS).toEqual(["auto", "table", "list", "grid"]);
  });

  it("uses the URL first, then the saved default, then the page's usual view", () => {
    expect(resolveView({ requested: "grid", saved: "table", usual: "list" })).toBe("grid");
    expect(resolveView({ requested: undefined, saved: "table", usual: "list" })).toBe("table");
    expect(resolveView({ requested: undefined, saved: "auto", usual: "grid" })).toBe("grid");
    expect(resolveView({ requested: undefined, saved: undefined, usual: "list" })).toBe("list");
  });

  it("takes the first value when a parameter repeats", () => {
    expect(resolveView({ requested: ["table", "grid"], saved: "auto", usual: "list" })).toBe(
      "table",
    );
  });

  it("ignores unrecognised values", () => {
    for (const bad of ["", "TABLE", "cards", "archived", 1, null, {}]) {
      expect(resolveView({ requested: bad, saved: bad, usual: "grid" })).toBe("grid");
      expect(isListView(bad)).toBe(false);
      expect(parseViewDefault(bad)).toBe("auto");
    }
  });

  it("builds a link that keeps the other query values", () => {
    expect(viewHref("/app/w/guests", { view: "archived", q: "sam", layout: "grid" }, "table")).toBe(
      "/app/w/guests?view=archived&q=sam&layout=table",
    );
    expect(viewHref("/app/w/plan/events", {}, "list")).toBe("/app/w/plan/events?layout=list");
    expect(viewHref("/p", { tab: ["a", "b"], empty: "", none: undefined }, "grid")).toBe(
      "/p?tab=a&layout=grid",
    );
  });
});

describe("row spacing", () => {
  it("offers Comfortable then Compact, Comfortable by default", () => {
    expect(ROW_SPACINGS).toEqual(["comfortable", "compact"]);
    for (const v of [undefined, "", "COMPACT", "dense", 1, null, {}, "comfortable"]) {
      expect(parseSpacing(v)).toBe("comfortable");
    }
    expect(parseSpacing("compact")).toBe("compact");
    expect(parseSpacing(["compact", "comfortable"])).toBe("compact");
  });

  it("builds a link that keeps layout, sort, filters and archive state", () => {
    const query = { view: "archived", layout: "list", sort: "title", dir: "desc", q: "ada" };
    expect(spacingHref("/app/w/guests", query, "compact")).toBe(
      "/app/w/guests?view=archived&layout=list&sort=title&dir=desc&q=ada&spacing=compact",
    );
    expect(spacingHref("/app/w/guests", { ...query, spacing: "compact" }, "comfortable")).toBe(
      "/app/w/guests?view=archived&layout=list&sort=title&dir=desc&q=ada",
    );
    expect(spacingHref("/app/w/guests", { spacing: "compact" }, "comfortable")).toBe(
      "/app/w/guests",
    );
  });

  it("is kept when the layout changes", () => {
    expect(viewHref("/p", { spacing: "compact", layout: "list" }, "grid")).toBe(
      "/p?spacing=compact&layout=grid",
    );
  });
});

describe("queryHref", () => {
  it("keeps only the values that are set", () => {
    expect(queryHref("/g", { view: "archived", layout: undefined, event: "e1", q: "" })).toBe(
      "/g?view=archived&event=e1",
    );
    expect(queryHref("/g", { view: null })).toBe("/g");
  });
});
