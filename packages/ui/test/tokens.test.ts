/**
 * D21 (ink on paper, issue #257): the colour tokens keep the contrast the canon promises in
 * both themes, and no code refers to the token they replaced. Tailwind emits nothing for a
 * utility whose token does not exist, so a stale `border-line` would silently lose its edge.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const styles = readFileSync(path.join(root, "packages/ui/src/styles.css"), "utf8");

type Theme = Record<"bg" | "wash" | "fg" | "muted" | "edge" | "rule", string>;

/** The `--shoko-*` values declared in the first block that follows `selector`. */
function theme(selector: string): Theme {
  const start = styles.indexOf(selector);
  expect(start, `${selector} in styles.css`).toBeGreaterThanOrEqual(0);
  const block = styles.slice(start, styles.indexOf("}", start));
  const value = (name: string) => {
    const match = block.match(new RegExp(`--shoko-${name}:\\s*(#[0-9a-fA-F]{6});`));
    expect(match, `--shoko-${name} under ${selector}`).not.toBeNull();
    return match![1]!;
  };
  return {
    bg: value("bg"),
    wash: value("wash"),
    fg: value("fg"),
    muted: value("muted"),
    edge: value("edge"),
    rule: value("rule"),
  };
}

/** WCAG 2.x contrast ratio of two sRGB hex colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const themes: Array<[string, Theme]> = [
  ["light", theme(":root {")],
  ["dark (system)", theme(':root:not([data-theme="light"]) {')],
  ["dark (chosen)", theme(':root[data-theme="dark"] {')],
];

describe.each(themes)("the %s theme", (_name, t) => {
  it.each([
    ["ink", "fg", 7],
    ["secondary text", "muted", 7],
    ["a control's edge", "edge", 3],
  ] as const)("keeps %s readable on paper and on sunk paper", (_what, token, floor) => {
    expect(contrast(t[token], t.bg)).toBeGreaterThanOrEqual(floor);
    expect(contrast(t[token], t.wash)).toBeGreaterThanOrEqual(floor);
  });

  it("keeps the divider fainter than a control's edge", () => {
    expect(contrast(t.rule, t.bg)).toBeLessThan(contrast(t.edge, t.bg));
  });

  it("is not pure black or white", () => {
    for (const value of Object.values(t)) {
      expect(["#000000", "#ffffff"]).not.toContain(value.toLowerCase());
    }
  });
});

it("declares the same dark values for the system setting and an explicit choice", () => {
  expect(themes[1]![1]).toEqual(themes[2]![1]);
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "node_modules" || name === ".next") return [];
    if (statSync(full).isDirectory()) return sources(full);
    return /\.(tsx?|css)$/.test(name) ? [full] : [];
  });
}

it("leaves no use of the removed `line` token", () => {
  const stale =
    /(?<![\w-])(?:border|divide|outline|ring|bg|text|fill|stroke)-line\b|--(?:color|shoko)-line\b/;
  const offenders = [
    ...sources(path.join(root, "packages/ui/src")),
    ...sources(path.join(root, "apps/web/app")),
  ].filter((file) => stale.test(readFileSync(file, "utf8")));
  expect(offenders.map((file) => path.relative(root, file))).toEqual([]);
});
