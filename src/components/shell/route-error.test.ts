import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RouteError } from "./route-error";

const render = (props: Partial<Parameters<typeof RouteError>[0]> & { error: unknown }) =>
  renderToStaticMarkup(
    createElement(RouteError, {
      retry: () => {},
      homeHref: "/app/w1",
      homeLabel: "Go to Home",
      standalone: false,
      ...props,
    }),
  );

describe("RouteError", () => {
  it("offers Try again, a way home and the reference code", () => {
    const html = render({ error: Object.assign(new Error("x"), { digest: "123456" }) });
    expect(html).toContain("Try again");
    expect(html).toContain('href="/app/w1"');
    expect(html).toContain("Go to Home");
    expect(html).toContain("Reference code:");
    expect(html).toContain("123456");
  });

  it("never shows the error message, even a private one", () => {
    const html = render({
      error: Object.assign(new Error("row for guest@example.com failed"), { digest: "99" }),
    });
    expect(html).not.toContain("guest@example.com");
    expect(html).not.toContain("failed");
  });

  it("omits the reference code when there is no digest", () => {
    expect(render({ error: new Error("x") })).not.toContain("Reference code");
  });

  it("draws its own main landmark only when nothing above it does", () => {
    expect(render({ error: null, standalone: false })).not.toContain("<main");
    expect(render({ error: null, standalone: true })).toContain('<main id="main"');
  });

  it("says the same thing on a guest route whatever the failure was", () => {
    const a = render({
      error: Object.assign(new Error("token missing"), { digest: "1" }),
      guest: true,
    });
    const b = render({ error: Object.assign(new Error("db down"), { digest: "1" }), guest: true });
    expect(a).toBe(b);
    expect(a).toContain("We couldn");
    expect(a).not.toContain("token");
    expect(a).not.toContain("workspace");
  });
});
