import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import GlobalError from "./global-error";

describe("GlobalError", () => {
  const render = (error: unknown) =>
    renderToStaticMarkup(createElement(GlobalError, { error, retry: () => {} }));

  it("is its own document, with its own styles and the saved-theme script", () => {
    const html = render(Object.assign(new Error("x"), { digest: "555" }));
    expect(html).toContain("<html");
    expect(html).toContain("<body");
    expect(html).toContain("<style>");
    expect(html).toContain("data-theme");
    expect(html).toContain("Try again");
    expect(html).toContain('href="/"');
  });

  it("shows the reference code and never the error's message", () => {
    const html = render(Object.assign(new Error("db password is hunter2"), { digest: "555" }));
    expect(html).toContain("555");
    expect(html).not.toContain("hunter2");
  });

  it("works without a digest", () => {
    expect(render(new Error("x"))).not.toContain("Reference code");
  });
});
