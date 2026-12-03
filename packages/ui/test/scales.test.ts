/**
 * D21's closed scales (issue #286): sizes, spacing, widths, weights and breakpoints exist only as
 * `packages/ui/src/styles.css` declares them. Tailwind emits nothing for a class whose step is not
 * declared and says nothing about it, so a `p-7` or `text-4xl` would silently lose its style.
 * This compiles the real stylesheet and checks every such class the source uses.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { compile } from "tailwindcss";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const uiSrc = path.join(root, "packages/ui/src");
const tailwindDir = path.dirname(
  path.join(root, "packages/ui/node_modules/tailwindcss/package.json"),
);

let build: (candidates: string[]) => string;

beforeAll(async () => {
  const compiler = await compile(readFileSync(path.join(uiSrc, "styles.css"), "utf8"), {
    base: uiSrc,
    loadStylesheet: async (id, base) => {
      // Fonts add only @font-face rules; nothing here depends on them.
      if (id.startsWith("@fontsource/")) return { path: id, base, content: "" };
      const file =
        id === "tailwindcss" ? path.join(tailwindDir, "index.css") : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, "utf8") };
    },
  });
  build = (candidates) => compiler.build(candidates);
});

/** True when Tailwind writes a rule for `cls` from the real stylesheet. */
function generates(cls: string): boolean {
  const selector = "." + cls.replace(/[^\w-]/g, (c) => "\\" + c);
  return build([cls]).includes(selector);
}

const NUMBER = String.raw`\d+(?:\.\d+)?|px`;
const NAMED = String.raw`[0-9]?xs|sm|md|lg|[0-9]?xl|base|code|display|label|field|narrow|form|text|wide|page|prose`;
/** A class that takes a step from one of the closed scales, with any variants in front. */
const SCALED = new RegExp(
  String.raw`(?<=^|[\s"'\`])((?:[\w-]+(?:\[[^\]\s]*\])?:)*-?` +
    "(?:" +
    [
      String.raw`(?:p[xytblrse]?|m[xytblrse]?|gap(?:-[xy])?|space-[xy]|inset(?:-[xy])?|top|right|bottom|left|translate-[xy]|scroll-[mp][xytblr]?)-(?:${NUMBER}|label)`,
      String.raw`(?:w|h|size|min-w|min-h|max-w|max-h|basis)-(?:${NUMBER}|${NAMED})`,
      String.raw`text-(?:${NAMED})`,
      String.raw`font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)`,
      String.raw`tracking-(?:tighter|tight|normal|wide|wider|widest)`,
      String.raw`leading-(?:${NUMBER}|none|tight|snug|normal|relaxed|loose)`,
    ].join("|") +
    String.raw`))(?=$|[\s"'\`])`,
  "gm",
);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "node_modules" || name === ".next") return [];
    if (statSync(full).isDirectory()) return sources(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("the closed scales", () => {
  it.each([
    ["a spacing step that is not declared", "p-7"],
    ["a size from Tailwind's default type scale", "text-4xl"],
    ["a default width", "max-w-xl"],
    ["a weight Plex is not loaded at", "font-bold"],
    ["a breakpoint that is not declared", "xl:p-4"],
  ])("generate nothing for %s (%s)", (_what, cls) => {
    expect(generates(cls)).toBe(false);
  });

  it.each([["p-0"], ["-mx-1"], ["top-1/2"], ["md:p-6"], ["max-w-prose"], ["text-display"]])(
    "still generate %s",
    (cls) => {
      expect(generates(cls)).toBe(true);
    },
  );

  it("define every scale variable the hand-written CSS reads", () => {
    // Tailwind writes a theme variable only when something uses it, and a `var()` with no
    // definition falls back to nothing, as silently as a missing class.
    const css = build([]);
    const read = ["prose.css", "styles.css"].flatMap((name) => [
      ...readFileSync(path.join(uiSrc, name), "utf8").matchAll(
        /var\(--((?:text|spacing|container|font-weight|tracking|leading)-[\w-]+)\)/g,
      ),
    ]);
    expect(read.length).toBeGreaterThan(20);
    const undefinedVars = read
      .map(([, name]) => name!)
      .filter((name) => !css.includes(`--${name}:`));
    expect([...new Set(undefinedVars)]).toEqual([]);
  });

  it("cover every size, spacing, width, weight and tracking class in the source", () => {
    const missing: string[] = [];
    for (const file of [...sources(uiSrc), ...sources(path.join(root, "apps/web/app"))]) {
      const text = readFileSync(file, "utf8");
      for (const [, cls] of text.matchAll(SCALED)) {
        if (!generates(cls!)) missing.push(`${path.relative(root, file)}: ${cls}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});
