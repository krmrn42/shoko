import { describe, expect, it } from "vitest";
import { compileGrepPattern, globToRegExp, PatternError } from "../src/index";
import { compileLinePattern, firstMatch } from "../src/line-matcher";

/** The line matcher's view of a pattern: RE2, as grep runs it. */
const js = (p: string, ignoreCase = false) => {
  const c = compileGrepPattern(p, { ignoreCase });
  const re = compileLinePattern(c.source, c.flags);
  return { test: (line: string) => firstMatch(re, line) !== -1 };
};

describe("compileGrepPattern", () => {
  it("prefixes (?m) for turbopuffer so ^ and $ work per line", () => {
    expect(compileGrepPattern("^export").remote).toBe("(?m)^export");
    expect(compileGrepPattern("todo", { ignoreCase: true }).remote).toBe("(?m)(?i)todo");
  });

  it("folds a leading (?i) into ignore case", () => {
    const c = compileGrepPattern("(?i)hello");
    expect(c).toMatchObject({ ignoreCase: true, flags: "i", remote: "(?m)(?i)hello" });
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

describe("program size limit (security review N4)", () => {
  /** The reviewer's pattern: k alternatives of a 1,000-fold counted repetition. */
  const stall = (k: number) =>
    `(?:${Array.from({ length: k }, (_, i) => `[a-j]{1,1000}[0-9${String.fromCharCode(33 + (i % 14))}]$`).join("|")})`;

  it("rejects patterns that compile to a huge program, before compiling them", () => {
    for (const p of [
      stall(45),
      stall(2),
      "(?:a{1,1000}){1,1000}",
      "\\w{1,1000}\\s\\w{1,1000}",
      "(a|b|c){1,800}",
      "(?i)(?:x[\\p{L}\\d]{2,900}y){3}",
    ]) {
      expect(() => compileGrepPattern(p), p).toThrow(PatternError);
      expect(() => compileGrepPattern(p), p).toThrow(/too complex .* the limit is 2,500/);
    }
    // The 90,091-instruction pattern is refused by the estimate, without RE2's ~100 ms
    // compile on the request's thread.
    const started = performance.now();
    expect(() => compileGrepPattern(stall(45))).toThrow(/about 90,089 steps/);
    expect(performance.now() - started).toBeLessThan(20);
  });

  it("accepts realistic complex patterns", () => {
    const sizes: Record<string, number> = {};
    for (const p of [
      "TODO|FIXME|XXX",
      "\\b(?:foo|bar|baz)\\w*\\(",
      "(?:19|20)\\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])",
      "\\d{4}-\\d{2}-\\d{2}",
      "[A-Z][a-z]+(?:[A-Z][a-z]+){2,}",
      "[\\w.+-]+@[\\w-]+\\.[\\w.-]+",
      "\\d{1,3}(?:\\.\\d{1,3}){3}",
      "\\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\b",
      "^export (?:async )?function \\w+",
      "(?i)(?:get|set|has|is)[A-Z]\\w*(?:Async|Sync)?\\s*\\(",
      "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*\\}\\s+from\\s+[\"'][^\"']+[\"']",
      "https?://[^\\s)]+",
      "[0-9a-f]{64}",
      "(?i)[\\p{L}\\d]{3,50}",
      ".{200,}",
      "\\w{1,255}",
      // One {1,1000} still fits.
      "[a-z]{1,1000}",
      "(?i)\\w{1,1000}",
      "[a-z]{1,1000}|[0-9]{1,200}",
    ]) {
      expect(() => compileGrepPattern(p), p).not.toThrow();
      const c = compileGrepPattern(p);
      sizes[p] = compileLinePattern(c.source, c.flags).programSize();
    }
    expect(Math.max(...Object.values(sizes))).toBeLessThanOrEqual(2500);
  });
});

describe("line regex", () => {
  it("reports UTF-16 columns and honours ignore case", () => {
    const c = compileGrepPattern("straße", { ignoreCase: true });
    const re = compileLinePattern(c.source, c.flags);
    expect(firstMatch(re, "😀 STRASSE Straße")).toBe(11);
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
