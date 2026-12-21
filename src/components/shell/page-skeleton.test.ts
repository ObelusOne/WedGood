import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageSkeleton } from "./page-skeleton";
import { PAGE_TEMPLATE_WIDTH } from "./page-template";

describe("PageSkeleton", () => {
  it("announces one Loading status and hides the placeholders", () => {
    const html = renderToStaticMarkup(
      createElement(PageSkeleton, { template: "list", content: "rows" }),
    );
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain("Loading…");
    expect(html).not.toMatch(/<(button|a|input)\b/);
  });

  it.each(["reading", "list", "canvas"] as const)("uses the %s template's width", (template) => {
    const html = renderToStaticMarkup(
      createElement(PageSkeleton, { template, content: "sections" }),
    );
    expect(html).toContain(`data-page-template="${template}"`);
    expect(html).toContain(PAGE_TEMPLATE_WIDTH[template]);
  });

  it("stops the pulse for reduced motion", () => {
    const html = renderToStaticMarkup(
      createElement(PageSkeleton, { template: "list", content: "cards" }),
    );
    expect(html).toContain("motion-safe:animate-pulse");
    expect(html).not.toMatch(/(^|[ "])animate-pulse/);
  });
});
