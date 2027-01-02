import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";

const css = readFileSync(fileURLToPath(new URL("./tokens.css", import.meta.url)), "utf8");
const designSpec = readFileSync(
  fileURLToPath(new URL("../../docs/03-DESIGN.md", import.meta.url)),
  "utf8",
);

function tokenDeclarations(source: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const selector of [":root", "@theme static inline"]) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const block = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1];
    if (!block) throw new Error(`tokens.css has no ${selector} block`);
    for (const match of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      const [, name, value] = match;
      if (!name || !value) continue;
      if (declarations.has(name)) throw new Error(`${name} is declared more than once`);
      declarations.set(name, value.trim());
    }
  }
  return declarations;
}

const tokens = tokenDeclarations(css);

type Mode = "light" | "dark";

/** Splits `light-dark(a, b)` at its top-level comma (ADR-041); anything else is the same in both. */
function pick(value: string, mode: Mode): string {
  const inner = /^light-dark\(([\s\S]*)\)$/.exec(value)?.[1];
  if (inner === undefined) return value;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      return (mode === "light" ? inner.slice(0, i) : inner.slice(i + 1)).trim();
    }
  }
  throw new Error(`Malformed light-dark(): ${value}`);
}

function resolve(name: string, mode: Mode = "light", seen = new Set<string>()): string {
  if (seen.has(name)) throw new Error(`Circular token reference at ${name}`);
  seen.add(name);
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`Unknown token ${name}`);
  const chosen = pick(value, mode);
  const reference = /^var\((--[\w-]+)\)$/.exec(chosen)?.[1];
  return reference ? resolve(reference, mode, seen) : chosen.toLowerCase();
}

describe("Stitch tokens", () => {
  const yamlColors = /^colors:\n([\s\S]*?)^typography:/m.exec(designSpec)?.[1] ?? "";
  const specColors = [...yamlColors.matchAll(/^\s+([\w-]+):\s*'(#[0-9a-fA-F]{6})'/gm)];

  it("defines exactly the colour tokens listed in docs/03-DESIGN.md", () => {
    const specNames = specColors.map(([, name]) => `--stitch-${name}`).sort();
    const cssNames = [...tokens.keys()].filter((name) => name.startsWith("--stitch-")).sort();
    expect(specNames.length).toBeGreaterThan(40);
    expect(cssNames).toEqual(specNames);
  });

  it.each(specColors.map(([, name, hex]) => [name, hex] as const))(
    "--stitch-%s is preserved verbatim",
    (name, hex) => {
      expect(resolve(`--stitch-${name}`)).toBe(hex?.toLowerCase());
    },
  );
});

describe("approved ADR-014 and ADR-054 roles", () => {
  it.each([
    // ADR-054 (RF-02A): deep rose with white text is the one main action; blush marks selection.
    ["--color-action-primary", "#8b4b58"],
    ["--color-on-action-primary", "#ffffff"],
    ["--color-action-emphasis", "#8b4b58"],
    ["--color-on-action-emphasis", "#ffffff"],
    ["--color-selected", "#d88c9a"],
    ["--color-on-selected", "#1b1c1a"],
    ["--color-action-secondary", "#3d5a50"],
    ["--color-on-action-secondary", "#ffffff"],
    ["--color-accent-gold", "#d4af37"],
    ["--color-nav-selected", "#8b4b58"],
    ["--color-progress-fill", "#3d5a50"],
    ["--color-focus", "#3d5a50"],
  ])("%s resolves to %s", (token, hex) => {
    expect(resolve(token)).toBe(hex);
  });
});

// [foreground, background, minimum ratio, purpose]
const TEXT = 4.5;
const NON_TEXT = 3;
const pairs: Array<[string, string, number, string]> = [
  ["--color-ink", "--color-canvas", TEXT, "body text"],
  ["--color-ink", "--color-surface", TEXT, "card text"],
  ["--color-ink", "--color-surface-sunken", TEXT, "input text"],
  ["--color-ink-muted", "--color-canvas", TEXT, "secondary text"],
  ["--color-ink-muted", "--color-surface", TEXT, "secondary card text"],
  ["--color-ink-muted", "--color-surface-sunken", TEXT, "placeholder/hint text"],
  ["--color-ink-muted", "--color-surface-muted", TEXT, "muted panel text"],
  ["--color-on-action-primary", "--color-action-primary", TEXT, "primary button"],
  ["--color-on-action-primary", "--color-action-primary-hover", TEXT, "primary hover"],
  ["--color-on-action-primary", "--color-action-primary-pressed", TEXT, "primary pressed"],
  ["--color-on-action-emphasis", "--color-action-emphasis", TEXT, "emphasis button"],
  ["--color-on-action-emphasis", "--color-action-emphasis-hover", TEXT, "emphasis hover"],
  ["--color-on-action-emphasis", "--color-action-emphasis-pressed", TEXT, "emphasis pressed"],
  ["--color-on-action-secondary", "--color-action-secondary", TEXT, "secondary button"],
  ["--color-on-action-secondary", "--color-action-secondary-hover", TEXT, "secondary hover"],
  ["--color-on-action-secondary", "--color-action-secondary-pressed", TEXT, "secondary pressed"],
  ["--color-action-primary", "--color-canvas", TEXT, "outline button text/border"],
  ["--color-action-primary", "--color-surface", TEXT, "outline button on card"],
  ["--color-action-primary", "--color-selected-subtle", TEXT, "outline hover"],
  ["--color-action-secondary", "--color-canvas", TEXT, "eucalyptus text (progress, confirmed)"],
  ["--color-action-secondary", "--color-surface", TEXT, "eucalyptus text on card"],
  ["--color-action-secondary", "--color-action-secondary-subtle", TEXT, "eucalyptus on tint"],
  ["--color-on-selected", "--color-selected", TEXT, "selected chip or toggle"],
  ["--color-on-selected", "--color-selected-hover", TEXT, "selected chip hover"],
  ["--color-ink", "--color-selected-subtle", TEXT, "selected card or row"],
  ["--color-action-emphasis", "--color-canvas", TEXT, "text link"],
  ["--color-action-emphasis", "--color-surface", TEXT, "text link on card"],
  ["--color-nav-selected", "--color-nav-selected-bg", TEXT, "selected nav item"],
  ["--color-nav-selected", "--color-canvas", TEXT, "selected nav indicator"],
  ["--color-status-confirmed-fg", "--color-status-confirmed-bg", TEXT, "confirmed badge"],
  ["--color-status-pending-fg", "--color-status-pending-bg", TEXT, "pending badge"],
  ["--color-status-ceremony-fg", "--color-status-ceremony-bg", TEXT, "ceremony badge"],
  ["--color-status-neutral-fg", "--color-status-neutral-bg", TEXT, "neutral badge"],
  ["--color-danger", "--color-canvas", TEXT, "error text"],
  ["--color-danger", "--color-surface", TEXT, "error text on card"],
  ["--color-on-danger-bg", "--color-danger-bg", TEXT, "error banner"],
  ["--color-focus", "--color-canvas", NON_TEXT, "focus ring on canvas"],
  ["--color-focus", "--color-surface", NON_TEXT, "focus ring on card"],
  ["--color-focus", "--color-surface-sunken", NON_TEXT, "focus ring on linen"],
  ["--color-border-control", "--color-canvas", NON_TEXT, "input boundary"],
  ["--color-border-control", "--color-surface", NON_TEXT, "input boundary on card"],
  ["--color-border-control", "--color-surface-sunken", NON_TEXT, "input boundary vs fill"],
  ["--color-progress-fill", "--color-progress-track", NON_TEXT, "progress value"],
];

const badgePairs: Array<[string, string, number, string]> = [
  ["--color-status-info-fg", "--color-status-info-bg", TEXT, "info badge"],
  ["--color-status-danger-fg", "--color-status-danger-bg", TEXT, "danger badge"],
  // RF-07A: the six household avatar colours. The initials are decorative, but they must read.
  ...[1, 2, 3, 4, 5, 6].map(
    (n) =>
      [`--color-household-${n}-fg`, `--color-household-${n}-bg`, TEXT, `household colour ${n}`] as [
        string,
        string,
        number,
        string,
      ],
  ),
];

describe("WCAG 2.2 AA contrast for semantic pairs", () => {
  it.each([...pairs, ...badgePairs])("%s on %s ≥ %d:1 (%s)", (fg, bg, min) => {
    expect(contrastRatio(resolve(fg), resolve(bg))).toBeGreaterThanOrEqual(min);
  });

  it("rejects white text on blush, so blush never fills a button", () => {
    expect(contrastRatio("#ffffff", resolve("--color-selected"))).toBeLessThan(TEXT);
    expect(resolve("--color-on-selected")).not.toBe("#ffffff");
  });
});

describe("dark theme (ADR-041)", () => {
  const colourTokens = [...tokens.keys()].filter(
    (name) =>
      name.startsWith("--color-") && !["--color-transparent", "--color-current"].includes(name),
  );

  it("gives every semantic colour a light and a dark value", () => {
    expect(colourTokens.length).toBeGreaterThan(40);
    for (const name of colourTokens) {
      expect(tokens.get(name), name).toMatch(/^light-dark\(/);
    }
  });

  it("keeps the light theme exactly as approved", () => {
    expect(resolve("--color-canvas", "light")).toBe("#fbf9f6");
    expect(resolve("--color-ink", "light")).toBe("#1b1c1a");
  });

  it("fills the primary button with the light rose and a dark label, keeps blush for selection and gold as decoration", () => {
    expect(resolve("--color-action-primary", "dark")).toBe("#efbdc7");
    expect(resolve("--color-on-action-primary", "dark")).toBe("#3d1520");
    expect(resolve("--color-selected", "dark")).toBe("#d88c9a");
    expect(resolve("--color-on-selected", "dark")).toBe("#1b1c1a");
    expect(resolve("--color-accent-gold", "dark")).toBe("#d4af37");
  });

  it("uses a warm canvas, not neutral black", () => {
    const hex = resolve("--color-canvas", "dark");
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
    expect(r).toBeGreaterThan(b);
    expect(r).toBeGreaterThanOrEqual(g);
  });

  it.each([...pairs, ...badgePairs])("%s on %s ≥ %d:1 in dark (%s)", (fg, bg, min) => {
    expect(contrastRatio(resolve(fg, "dark"), resolve(bg, "dark"))).toBeGreaterThanOrEqual(min);
  });

  it.each([
    ["--color-ink", "--color-action-secondary-subtle", "text on a confirmed tint"],
    ["--color-ink", "--color-selected-subtle", "text on a selected choice"],
    ["--color-ink", "--color-nav-selected-bg", "text on a highlighted row"],
    ["--color-ink", "--color-surface-muted", "text on a muted panel"],
  ])("%s on %s ≥ 4.5:1 in both themes (%s)", (fg, bg) => {
    for (const mode of ["light", "dark"] as const) {
      expect(contrastRatio(resolve(fg, mode), resolve(bg, mode))).toBeGreaterThanOrEqual(TEXT);
    }
  });
});

describe("contrastRatio", () => {
  it("matches known reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  it("rejects malformed colours", () => {
    expect(() => contrastRatio("red", "#ffffff")).toThrow();
  });
});

describe("type, shape and elevation (ADR-081)", () => {
  const em = (name: string) => Number.parseFloat(tokens.get(name) ?? "0");

  it("sets labels with no wide tracking, so sentence case reads naturally", () => {
    expect(tokens.has("--text-label-lg--letter-spacing")).toBe(false);
    expect(em("--text-label-md--letter-spacing")).toBeLessThanOrEqual(0.02);
    expect(em("--text-label-sm--letter-spacing")).toBeLessThanOrEqual(0.02);
  });

  it("gives working headings and figures a semibold sans size", () => {
    expect(tokens.get("--text-title")).toBe("1.125rem");
    expect(tokens.get("--text-title--font-weight")).toBe("600");
    expect(tokens.get("--text-figure")).toBe("1.5rem");
    expect(tokens.get("--text-figure--font-weight")).toBe("600");
  });

  it("rounds shapes in order, from a control to a sheet", () => {
    const radii = ["hairline", "control", "card", "panel", "sheet"].map((n) =>
      Number.parseFloat(tokens.get(`--radius-${n}`) ?? "NaN"),
    );
    expect(radii).toEqual([...radii].sort((a, b) => a - b));
    expect(new Set(radii).size).toBe(radii.length);
    expect(radii[1]).toBe(0.5);
  });

  it("draws every elevation as two warm layers that deepen in dark", () => {
    for (const level of ["sm", "md", "lg"]) {
      const value = tokens.get(`--shadow-ambient-${level}`) ?? "";
      expect(value.match(/light-dark\(/g)?.length, level).toBe(2);
    }
  });
});

describe("rose ink matches the primary fill (ADR-054)", () => {
  it.each(["light", "dark"] as const)("keeps link and button rose identical in %s", (mode) => {
    for (const suffix of ["", "-hover", "-pressed"]) {
      expect(resolve(`--color-action-emphasis${suffix}`, mode)).toBe(
        resolve(`--color-action-primary${suffix}`, mode),
      );
    }
    expect(resolve("--color-on-action-emphasis", mode)).toBe(
      resolve("--color-on-action-primary", mode),
    );
  });
});
