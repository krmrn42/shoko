import { describe, expect, it } from "vitest";
import { compileGrepPattern, globToRegExp, PatternError } from "../src/index";
import { matchLines } from "../src/line-matcher";

const js = (p: string, ignoreCase = false) => {
  const c = compileGrepPattern(p, { ignoreCase });
  return new RegExp(c.source, c.flags);
};

describe("compileGrepPattern", () => {
  it("prefixes (?m) for turbopuffer so ^ and $ work per line", () => {
    expect(compileGrepPattern("^export").remote).toBe("(?m)^export");
    expect(compileGrepPattern("todo", { ignoreCase: true }).remote).toBe("(?m)(?i)todo");
  });

  it("folds a leading (?i) into ignore case", () => {
    const c = compileGrepPattern("(?i)hello");
    expect(c).toMatchObject({ ignoreCase: true, flags: "iu", remote: "(?m)(?i)hello" });
    expect(js("(?i)hello").test("HeLLo")).toBe(true);
  });

  it("translates Rust-only syntax to JavaScript", () => {
    expect(js("(?P<name>ab)c").test("abc")).toBe(true);
    expect(compileGrepPattern("(?P<name>ab)").remote).toBe("(?m)(?:ab)");
    expect(js("[[:digit:]]+x").test("12x")).toBe(true);
    expect(js("\\x{41}").test("A")).toBe(true);
    expect(js("\\pL").test("é")).toBe(true);
    expect(js("a\\-b\\#").test("a-b#")).toBe(true);
    expect(js("[]a]").test("]")).toBe(true);
    expect(js("a}").test("a}")).toBe(true);
    expect(js("(?i:abc)d").test("ABCd")).toBe(true);
  });

  it("rejects unsupported syntax with an actionable message", () => {
    const cases: Array<[string, RegExp]> = [
      ["foo(?=bar)", /Look-around/],
      ["(?<!a)b", /Look-around/],
      ["(a)\\1", /Backreferences/],
      ["\\Afoo", /use \^ and \$/],
      ["a{5000}", /above 1000/],
      ["a{", /escaped/],
      ["foo(?x)", /Inline flag|start of the pattern/],
      ["[a-z&&[^b]]", /Nested|set operations/],
      ["", /empty/],
      ["abc\\", /backslash/],
      ["(", /Invalid regular expression/],
    ];
    for (const [p, msg] of cases) {
      expect(() => compileGrepPattern(p), p).toThrow(PatternError);
      expect(() => compileGrepPattern(p), p).toThrow(msg);
    }
  });
});

describe("matchLines", () => {
  it("returns 0-based lines and columns per text", async () => {
    const { matches, more } = await matchLines({
      texts: ["alpha\nbeta TODO\n", "TODO first\nnone"],
      source: "TODO",
      flags: "u",
      maxMatches: 10,
    });
    expect(more).toBe(false);
    expect(matches).toEqual([
      { text: 0, line: 1, column: 5 },
      { text: 1, line: 0, column: 0 },
    ]);
  });

  it("stops at maxMatches and reports more", async () => {
    const res = await matchLines({ texts: ["a\na\na\n"], source: "a", flags: "u", maxMatches: 2 });
    expect(res.matches).toHaveLength(2);
    expect(res.more).toBe(true);
  });

  it("kills a catastrophic pattern instead of freezing the process", async () => {
    const started = performance.now();
    await expect(
      matchLines({
        texts: [`${"a".repeat(40)}!`],
        source: "(a+)+$",
        flags: "u",
        maxMatches: 10,
        timeoutMs: 300,
      }),
    ).rejects.toThrow(/too long/);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("globToRegExp", () => {
  it("matches turbopuffer glob semantics", () => {
    expect(globToRegExp("src/**/*.ts").test("src/a/b/c.ts")).toBe(true);
    expect(globToRegExp("src/**/*.ts").test("src/c.ts")).toBe(true);
    // turbopuffer's `*` crosses `/` (verified live).
    expect(globToRegExp("*.md").test("docs/a.md")).toBe(true);
    expect(globToRegExp("docs/*.md").test("docs/sub/c.md")).toBe(true);
    expect(globToRegExp("?.md").test("a.md")).toBe(true);
    expect(globToRegExp("**/*.md").test("docs/a.md")).toBe(true);
    expect(globToRegExp("{a,b}.txt").test("b.txt")).toBe(true);
    expect(globToRegExp("docs/**", true).test("Docs/x")).toBe(true);
  });
});
