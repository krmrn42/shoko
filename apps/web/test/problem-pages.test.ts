/**
 * Issue #138: the problem page "Claude Code across many repos: three ways". What it promises a
 * reader and the marketer: the title and description a search result shows, prices that cannot
 * drift from the meter's, one call to action, Claude Code claims that point at the pages our
 * research read, and a page that agents and crawlers can find (sitemap, llms.txt, .md twin).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type * as ContentModule from "../app/(marketing)/_lib/content";
import type * as MetadataModule from "../app/(marketing)/_lib/metadata";
import type * as PricingModule from "../app/(marketing)/_lib/pricing";

const webRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(webRoot, "../..");
const SLUG = "claude-code-multiple-repos";
const BASE = "https://stillshoko.com";

let content: typeof ContentModule;
let metadata: typeof MetadataModule;
let pricing: typeof PricingModule;

beforeAll(async () => {
  process.chdir(webRoot);
  process.env.WEB_PUBLIC_URL = BASE;
  process.env.MCP_PUBLIC_URL = "https://mcp.stillshoko.com";
  content = await import("../app/(marketing)/_lib/content");
  metadata = await import("../app/(marketing)/_lib/metadata");
  pricing = await import("../app/(marketing)/_lib/pricing");
});

const raw = () => readFileSync(path.join(webRoot, "content/guides", `${SLUG}.md`), "utf8");
const page = () => {
  const g = content.getGuide(SLUG);
  if (!g) throw new Error("guide not found");
  return g;
};

describe("problem page: Claude Code across many repos", () => {
  it("is a guide served from a content file", () => {
    expect(content.guideSlugs).toContain(SLUG);
    expect(content.getGuide("no-such-guide")).toBeNull();
  });

  it("has the title and description a search result shows", () => {
    const g = page();
    expect(g.title).toBe("Claude Code across many repos: three ways");
    // The marketing layout's template is "%s · Shoko".
    expect(`${g.title} · Shoko`).toHaveLength(49);
    expect(g.description).toBe(
      "How to make Claude Code see other repositories: --add-dir, a workspace-root repo, or a hosted read-only index over MCP. Trade-offs of each, with sources.",
    );
    expect(g.description).toHaveLength(153);
  });

  it("sets its canonical path and its markdown twin", () => {
    const m = metadata.guideMetadata(SLUG);
    expect(m.title).toBe("Claude Code across many repos: three ways");
    expect(m.alternates?.canonical).toBe(`/${SLUG}`);
    expect(m.alternates?.types).toEqual({ "text/markdown": `/${SLUG}.md` });
    expect(() => metadata.guideMetadata("no-such-guide")).toThrow();
  });

  it("starts with the working title as its only H1", () => {
    const h1 = page().markdown.match(/^# .+$/gm);
    expect(h1).toEqual(["# Claude Code across many repos: three ways"]);
  });

  it("types no price or free-plan number: each comes from pricing.ts", () => {
    const { frequencies, pricing: p } = pricing;
    const source = raw();
    expect(source).not.toMatch(/\$\s?\d/);
    expect(source).not.toMatch(new RegExp(`\\b${p.freeMegabytes}\\s?MB`));
    expect(source).not.toMatch(/\d+ librar/);

    const md = page().markdown;
    for (const f of frequencies) expect(md).toContain(`$${f.rate}`);
    expect(md).toContain(`$${p.minimumMonthly} minimum`);
    expect(md).toContain(`${p.freeMegabytes} MB and ${p.freeLibraries} libraries`);
    expect(md).not.toMatch(/\{\{\w+\}\}/);
  });

  it("has one call to action, Start free to /sign-up, and the contact address once", () => {
    const md = page().markdown;
    const links = [...md.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => [m[1], m[2]]);
    const internal = links.filter(([, href]) => !href!.startsWith("https://code.claude.com/"));
    expect(internal).toEqual([["Start free", `${BASE}/sign-up`]]);
    expect(md.split("hello@stillshoko.com")).toHaveLength(2);
    expect(md).not.toMatch(/\bdemo\b|setup call|book a call/i);

    const parts = content.splitCallToAction(md);
    expect(parts).not.toBeNull();
    expect(parts!.before).toContain("## Try it");
    expect(parts!.before).not.toContain("Start free");
    expect(parts!.after.trim()).toBe("Questions: hello@stillshoko.com");
  });

  it("finds no call to action in text that has none", () => {
    expect(content.splitCallToAction("# Title\n\nNo button here.\n")).toBeNull();
    expect(
      content.splitCallToAction("Inline [Start free](/sign-up) is not a button.\n"),
    ).toBeNull();
    expect(content.splitCallToAction("[Start free](/sign-up)\n")).toEqual({
      before: "",
      after: "",
    });
  });

  it("uses none of the words the messaging avoids", () => {
    const md = page().markdown.toLowerCase();
    for (const word of [
      "real-time",
      "realtime",
      "permission-aware",
      "respects your permissions",
      "knowledge base",
      "knowledge graph",
      "context engine",
      "memory",
      "ai-powered",
      "enterprise search",
      "enterprise-grade",
      "secure",
      "seamless",
      "powerful",
      "supercharge",
      "unlock",
      "effortless",
      "in minutes",
      "customers",
    ]) {
      expect(md, word).not.toContain(word);
    }
    // "live" only in "not a live query", the objection answer's own words.
    expect(md.match(/\blive\b/g) ?? []).toHaveLength(1);
    expect(md).toContain("not a live query");
  });

  it("is 600 to 1,100 words", () => {
    const words = page().markdown.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThanOrEqual(600);
    expect(words).toBeLessThanOrEqual(1100);
  });

  it("links only Claude Code docs pages that kb/research recorded", () => {
    const research = readFileSync(
      path.join(repoRoot, "kb/research/claude-code-working-directories.md"),
      "utf8",
    );
    const external = [...page().markdown.matchAll(/\((https:\/\/[^)\s]+)\)/g)]
      .map((m) => m[1]!)
      .filter((url) => !url.startsWith(`${BASE}/`));
    expect(external.length).toBeGreaterThanOrEqual(3);
    for (const url of external) {
      expect(url, url).toMatch(/^https:\/\/code\.claude\.com\/docs\/en\/[a-z-]+#[a-z0-9-]+$/);
      const docPage = url.replace(/#.*$/, "");
      expect(research, url).toContain(`${docPage}.md`);
    }
  });
});

describe("where the page is listed", () => {
  it("is in the sitemap", async () => {
    const { GET } = await import("../app/(marketing)/sitemap.xml/route");
    const xml = await GET().text();
    expect(xml).toContain(`<loc>${BASE}/${SLUG}</loc>`);
  });

  it("is linked from llms.txt as markdown, with a one-line description", async () => {
    const { GET } = await import("../app/(marketing)/llms.txt/route");
    const text = await GET().text();
    expect(text).toContain(
      `- [Claude Code across many repos: three ways](${BASE}/${SLUG}.md): ${page().description}`,
    );
  });

  it("serves the markdown twin as text/markdown", async () => {
    const { GET } = await import("../app/(marketing)/md/[kind]/[...slug]/route");
    const res = await GET(new Request(`${BASE}/md/guides/${SLUG}`), {
      params: Promise.resolve({ kind: "guides", slug: [SLUG] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(await res.text()).toBe(page().markdown);

    const missing = await GET(new Request(`${BASE}/md/guides/nope`), {
      params: Promise.resolve({ kind: "guides", slug: ["nope"] }),
    });
    expect(missing.status).toBe(404);
  });

  it("has its .md rewrite in next.config.ts", () => {
    const config = readFileSync(path.join(webRoot, "next.config.ts"), "utf8");
    const rule = /source: "\/:guide\(([^)]+)\)\.md",\s*destination: "\/md\/guides\/:guide"/.exec(
      config,
    );
    expect(rule, "guide rewrite").not.toBeNull();
    expect(rule![1]!.split("|").sort()).toEqual([...content.guideSlugs].sort());
  });

  it("is linked from the footer and the quickstart, not from the header", () => {
    const chrome = readFileSync(
      path.join(webRoot, "app/(marketing)/_components/chrome.tsx"),
      "utf8",
    );
    const [header, footer] = chrome.split("const footerColumns");
    expect(footer).toContain(`href: "/${SLUG}"`);
    expect(header).not.toContain(SLUG);
    expect(content.getDoc("quickstart")!.markdown).toContain(`](/${SLUG})`);
  });
});
