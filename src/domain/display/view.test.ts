import { describe, expect, it } from "vitest";
import {
  LIST_VIEWS,
  ROW_SPACINGS,
  isListView,
  parseSpacing,
  parseViewDefault,
  queryHref,
  spacingHref,
  resolveResponsiveView,
  resolveView,
  screenOf,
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

describe("screenOf", () => {
  const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Mobile/15E148";
  const laptop = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit Chrome/120 Safari";

  it("trusts the browser's own report over the user agent", () => {
    expect(screenOf({ cookie: "wide", userAgent: phone })).toBe("wide");
    expect(screenOf({ cookie: "narrow", userAgent: laptop })).toBe("narrow");
  });

  it("guesses from the user agent until the browser has reported", () => {
    expect(screenOf({ cookie: undefined, userAgent: phone })).toBe("narrow");
    expect(screenOf({ cookie: undefined, userAgent: laptop })).toBe("wide");
    expect(screenOf({ cookie: undefined, userAgent: null })).toBe("wide");
  });

  it("ignores a cookie that is not a screen", () => {
    expect(screenOf({ cookie: "huge", userAgent: phone })).toBe("narrow");
    expect(screenOf({ cookie: "", userAgent: laptop })).toBe("wide");
  });
});

describe("resolveResponsiveView", () => {
  const usual = { narrow: "list", wide: "table" } as const;

  it("uses the screen's usual view when nobody has chosen", () => {
    expect(
      resolveResponsiveView({ requested: undefined, saved: "auto", usual, screen: "wide" }),
    ).toEqual({
      view: "table",
      adaptive: true,
    });
    expect(
      resolveResponsiveView({ requested: undefined, saved: "auto", usual, screen: "narrow" }),
    ).toEqual({
      view: "list",
      adaptive: true,
    });
  });

  it("lets ?layout= win on every screen, and then needs no screen hint", () => {
    for (const screen of ["narrow", "wide"] as const) {
      expect(resolveResponsiveView({ requested: "grid", saved: "auto", usual, screen })).toEqual({
        view: "grid",
        adaptive: false,
      });
    }
  });

  it("lets a saved default win over the screen", () => {
    expect(
      resolveResponsiveView({ requested: undefined, saved: "list", usual, screen: "wide" }),
    ).toEqual({
      view: "list",
      adaptive: false,
    });
  });

  it("lets ?layout= win over a saved default, and reads the first of a repeated value", () => {
    expect(
      resolveResponsiveView({
        requested: ["table", "grid"],
        saved: "list",
        usual,
        screen: "narrow",
      }).view,
    ).toBe("table");
  });

  it("ignores an unknown layout", () => {
    expect(
      resolveResponsiveView({ requested: "cards", saved: "nope", usual, screen: "wide" }),
    ).toEqual({
      view: "table",
      adaptive: true,
    });
  });

  it("is not adaptive when both screens use the same view", () => {
    const same = { narrow: "list", wide: "list" } as const;
    expect(
      resolveResponsiveView({ requested: undefined, saved: "auto", usual: same, screen: "wide" })
        .adaptive,
    ).toBe(false);
  });
});
