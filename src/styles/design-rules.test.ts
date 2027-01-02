import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * Source checks for the workspace design rules (ADR-081, docs/03-DESIGN.md). They read the
 * components as text, so a rule that agents could quietly drift from fails here instead of in a
 * screenshot review. The guest website's own looks (`features/website/site-look.ts`) are outside
 * the scan: each template is a deliberate, couple-chosen style.
 */

const SRC = fileURLToPath(new URL("..", import.meta.url));

function components(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return components(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

const files = components(SRC).map((path) => ({
  path: relative(SRC, path).split(sep).join("/"),
  text: readFileSync(path, "utf8"),
}));

/** Guest-facing, printed and identity surfaces, where the serif may set a small heading. */
const EDITORIAL: readonly RegExp[] = [
  /^app\/rsvp\//,
  /^app\/w\//,
  /^app\/page\.tsx$/,
  /^app\/app\/page\.tsx$/,
  /^app\/design-system\//,
  /^app\/app\/\[w\]\/plan\/events\/\[eventId\]\/layout\.tsx$/,
  /^features\/events\/(rsvp-|party-rsvp-form|qr-sheet)/,
  /^features\/timeline\/print-agenda/,
  /^features\/packages\/package-document-view/,
  /^features\/website\/template-picker/,
  /^components\/shell\/(hallmark|account-menu|workspace-shell)/,
];

const offenders = (pattern: RegExp, allowed: readonly RegExp[] = []) =>
  files
    .filter((f) => !allowed.some((rule) => rule.test(f.path)))
    .filter((f) => pattern.test(f.text))
    .map((f) => f.path);

describe("workspace design rules (ADR-081)", () => {
  it("scans the components", () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it("sets labels in sentence case, never with the uppercase utility", () => {
    expect(offenders(/["'`\s]uppercase["'`\s]/)).toEqual([]);
  });

  it("adds no wide letter-spacing to interface text", () => {
    expect(offenders(/tracking-(wide|wider|widest|\[0?\.\d+em\])/)).toEqual([]);
  });

  it("never sets placeholder or helper text in italic", () => {
    expect(offenders(/placeholder:italic/)).toEqual([]);
  });

  it("uses the sans title size for working headings, keeping the serif for page titles", () => {
    expect(offenders(/font-serif text-headline-(sm|md)/, EDITORIAL)).toEqual([]);
  });

  it("keeps the neutral outline button and the one deep-rose fill", () => {
    const button = files.find((f) => f.path === "components/ui/button.tsx")?.text ?? "";
    const outline = /outline:\s*"([^"]+)"/.exec(button)?.[1] ?? "";
    const primary = /primary:\s*"([^"]+)"/.exec(button)?.[1] ?? "";
    expect(outline).toContain("border-border-control");
    expect(outline).toContain("text-ink");
    // At rest it is never rose; only a pressed toggle takes the deep-rose edge (3:1 for its state).
    expect(outline).not.toMatch(/(^|\s)(border|text)-action-primary(\s|$)/);
    expect(outline).toContain("aria-pressed:border-action-primary");
    expect(primary).toContain("bg-action-primary");
  });
});
