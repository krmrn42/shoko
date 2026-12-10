/**
 * Issue #79: what search engines and AI agents get from the marketing site besides its words.
 * The sitemap dates every page by when its content last changed, the home page describes the
 * product in JSON-LD and has a markdown twin at /index.md, every page has a share card with its
 * own title, and the sign-in and sign-up pages ask not to be indexed.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type * as ContentModule from "../app/(marketing)/_lib/content";
import type * as LastmodModule from "../app/(marketing)/_lib/lastmod";
import type * as MetadataModule from "../app/(marketing)/_lib/metadata";
import type * as PagesModule from "../app/(marketing)/_lib/pages";
import type * as PricingModule from "../app/(marketing)/_lib/pricing";
import type * as SiteModule from "../app/(marketing)/_lib/site";
import type * as StructuredDataModule from "../app/(marketing)/_lib/structured-data";

const webRoot = path.resolve(import.meta.dirname, "..");
const BASE = "https://stillshoko.com";

let content: typeof ContentModule;
let lastmod: typeof LastmodModule;
let metadata: typeof MetadataModule;
let pages: typeof PagesModule;
let pricing: typeof PricingModule;
let site: typeof SiteModule;
let structured: typeof StructuredDataModule;

beforeAll(async () => {
  process.chdir(webRoot);
  process.env.WEB_PUBLIC_URL = BASE;
  process.env.MCP_PUBLIC_URL = "https://mcp.stillshoko.com";
  content = await import("../app/(marketing)/_lib/content");
  lastmod = await import("../app/(marketing)/_lib/lastmod");
  metadata = await import("../app/(marketing)/_lib/metadata");
  pages = await import("../app/(marketing)/_lib/pages");
  pricing = await import("../app/(marketing)/_lib/pricing");
  site = await import("../app/(marketing)/_lib/site");
  structured = await import("../app/(marketing)/_lib/structured-data");
});

afterEach(() => {
  vi.useRealTimers();
});

async function sitemap(): Promise<{ loc: string; lastmod: string | null }[]> {
  const { GET } = await import("../app/(marketing)/sitemap.xml/route");
  const xml = await GET().text();
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => ({
    loc: /<loc>([^<]+)<\/loc>/.exec(m[1]!)![1]!,
    lastmod: /<lastmod>([^<]+)<\/lastmod>/.exec(m[1]!)?.[1] ?? null,
  }));
}

async function renderHome(): Promise<string> {
  const { default: HomePage } = await import("../app/(marketing)/page");
  return renderToStaticMarkup(createElement(HomePage));
}

const RUN_LASTMOD = "run `pnpm web:lastmod` to date the change";

describe("sitemap lastmod", () => {
  it("lists every public page with a W3C date", async () => {
    const urls = await sitemap();
    expect(urls.map((u) => u.loc)).toEqual(
      pages.marketingPages().map((p) => `${BASE}${p.path === "/" ? "" : p.path}`),
    );
    expect(urls.length).toBeGreaterThan(20);
    for (const u of urls) expect(u.lastmod, u.loc).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("gives the date the page's content last changed, not the time of the request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-01T23:59:59Z"));
    const first = await sitemap();
    vi.setSystemTime(new Date("2027-03-02T00:00:01Z"));
    const second = await sitemap();
    expect(second).toEqual(first);
    for (const u of first) {
      const p = u.loc.slice(BASE.length) || "/";
      expect(u.lastmod, u.loc).toBe(lastmod.lastmodRecord[p]!.updated);
      expect(u.lastmod! < "2027-03-01", u.loc).toBe(true);
    }
  });

  it("has a record for exactly the pages in the sitemap, each from existing files", () => {
    const paths = pages.marketingPages().map((p) => p.path);
    expect(Object.keys(lastmod.lastmodRecord).sort(), RUN_LASTMOD).toEqual([...paths].sort());
    for (const p of pages.marketingPages()) {
      expect(p.sources.length, p.path).toBeGreaterThan(0);
      expect(() => lastmod.sourcesHash(p.sources), p.path).not.toThrow();
    }
  });

  it("is re-dated whenever a page's content changes", () => {
    const stale = pages
      .marketingPages()
      .filter((p) => lastmod.sourcesHash(p.sources) !== lastmod.lastmodRecord[p.path]?.sha256)
      .map((p) => p.path);
    expect(stale, `content changed: ${RUN_LASTMOD}`).toEqual([]);
    const today = new Date().toISOString().slice(0, 10);
    for (const [p, e] of Object.entries(lastmod.lastmodRecord)) {
      expect(e.updated, p).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.updated <= today, `${p} is dated in the future`).toBe(true);
    }
  });

  it("re-dates only what changed, to today, and drops pages that are gone", () => {
    const record = {
      "/kept": { updated: "2026-11-01", sha256: lastmod.sourcesHash(["content/docs/tools.md"]) },
      "/edited": { updated: "2026-11-02", sha256: "0000000000000000" },
      "/removed": { updated: "2026-11-03", sha256: "1111111111111111" },
    };
    const next = lastmod.updateRecord(
      record,
      [
        { path: "/kept", title: "Kept", sources: ["content/docs/tools.md"] },
        { path: "/edited", title: "Edited", sources: ["content/docs/billing.md"] },
        { path: "/new", title: "New", sources: ["content/docs/quickstart.md"] },
      ],
      "2026-12-10",
    );
    expect(next).toEqual({
      "/kept": record["/kept"],
      "/edited": {
        updated: "2026-12-10",
        sha256: lastmod.sourcesHash(["content/docs/billing.md"]),
      },
      "/new": {
        updated: "2026-12-10",
        sha256: lastmod.sourcesHash(["content/docs/quickstart.md"]),
      },
    });
    expect(Object.keys(next)).toEqual(["/kept", "/edited", "/new"]);
  });

  it("hashes the files' bytes and names, so a rename or an edit both count", () => {
    const a = lastmod.sourcesHash(["content/docs/tools.md"]);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(lastmod.sourcesHash(["content/docs/tools.md"])).toBe(a);
    expect(lastmod.sourcesHash(["content/docs/billing.md"])).not.toBe(a);
    expect(lastmod.sourcesHash(["content/docs/tools.md", "content/docs/billing.md"])).not.toBe(a);
    expect(() => lastmod.sourcesHash(["content/docs/no-such-file.md"])).toThrow();
  });
});

describe("home page structured data", () => {
  it("describes the product and its maker with what the page itself says", () => {
    const data = structured.homeStructuredData();
    expect(data["@context"]).toBe("https://schema.org");
    const graph = data["@graph"];
    expect(graph.map((n) => n["@type"]).sort()).toEqual(["Organization", "SoftwareApplication"]);
    const org = graph.find((n) => n["@type"] === "Organization")!;
    const app = graph.find((n) => n["@type"] === "SoftwareApplication")!;
    expect(org).toMatchObject({
      "@id": `${BASE}/#organization`,
      name: "Shoko",
      url: `${BASE}/`,
      email: site.siteConfig.contact.hello,
      logo: `${BASE}/apple-touch-icon.png`,
    });
    expect(app).toMatchObject({
      name: "Shoko",
      url: `${BASE}/`,
      description: site.siteConfig.description,
      publisher: { "@id": `${BASE}/#organization` },
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
        url: `${BASE}/pricing`,
        description: `${pricing.pricing.freeMegabytes} MB and ${pricing.pricing.freeLibraries} libraries are free.`,
      },
    });
  });

  it("is one ld+json block on the home page, which nothing in the data can close early", async () => {
    const html = await renderHome();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks).toHaveLength(1);
    expect(JSON.parse(blocks[0]![1]!)).toEqual(structured.homeStructuredData());
    expect(html.match(/<script/g)).toHaveLength(1);

    const hostile = structured.jsonLd({ name: "</script><script>alert(1)</script>" });
    expect(hostile).not.toContain("<");
    expect(JSON.parse(hostile)).toEqual({ name: "</script><script>alert(1)</script>" });
  });

  it("claims the free allowance the page shows", async () => {
    const text = (await renderHome()).replace(/<[^>]+>/g, "");
    const graph = structured.homeStructuredData()["@graph"];
    const app = graph.find((n) => n["@type"] === "SoftwareApplication")!;
    const offer = app.offers as { description: string };
    expect(text).toContain(offer.description);
  });
});

describe("share cards", () => {
  it("gives every page but the home page a card of its own, served by this site", () => {
    const urls = new Set<string>();
    for (const p of pages.marketingPages()) {
      const image = metadata.ogImageFor(p.path, p.title);
      expect(image.url, p.path).toMatch(/^\/og(\/.+)?\.png$/);
      expect(image).toMatchObject({ width: 1200, height: 630 });
      if (p.path !== "/") expect(image.alt).toBe(p.title);
      urls.add(image.url);
    }
    expect(urls.size).toBe(pages.marketingPages().length);
    expect(metadata.ogImageFor("/", "Home")).toBe(metadata.ogImage);
    expect(metadata.ogImageFor("/docs/connect/claude", "Claude").url).toBe(
      "/og/docs/connect/claude.png",
    );
  });

  it("puts the page's own card in its Open Graph and Twitter metadata", () => {
    const m = metadata.pageMetadata({ title: "Pricing", path: "/pricing" });
    expect(m.openGraph?.images).toEqual([metadata.ogImageFor("/pricing", "Pricing")]);
    expect(m.twitter).toMatchObject({ images: ["/og/pricing.png"] });
    const guide = metadata.guideMetadata("claude-code-multiple-repos");
    expect(guide.openGraph?.images).toEqual([
      metadata.ogImageFor(
        "/claude-code-multiple-repos",
        "Claude Code across many repos: three ways",
      ),
    ]);
  });

  it("names each page by the title its own metadata gives it", async () => {
    const titled = new Map(pages.marketingPages().map((p) => [p.path, p.title]));
    for (const [route, p] of [
      ["../app/(marketing)/pricing/page", "/pricing"],
      ["../app/(marketing)/connect/page", "/connect"],
      ["../app/(marketing)/changelog/page", "/changelog"],
    ] as const) {
      const mod = (await import(route)) as { metadata: { title: string } };
      expect(titled.get(p), p).toBe(mod.metadata.title);
    }
    for (const s of content.allDocSlugs) {
      expect(titled.get(`/docs/${s}`)).toBe(content.getDoc(s)!.title);
    }
    for (const s of content.pageSlugs) expect(titled.get(`/${s}`)).toBe(content.getPage(s)!.title);
    expect(titled.get("/")).toBe(site.siteConfig.tagline);
  });

  it("builds a card for every page but the home page, and no other", async () => {
    const route = await import("../app/(marketing)/og/[...path]/route");
    const params = route.generateStaticParams().map((p) => `/og/${p.path.join("/")}`);
    expect(params.sort()).toEqual(
      pages
        .marketingPages()
        .filter((p) => p.path !== "/")
        .map((p) => metadata.ogImageFor(p.path, p.title).url)
        .sort(),
    );
    expect(route.dynamicParams).toBe(false);
    expect(route.ogTitle(["docs", "quickstart.png"])).toBe(content.getDoc("quickstart")!.title);
    expect(route.ogTitle(["pricing.png"])).toBe("Pricing");
    expect(route.ogTitle(["docs", "quickstart"])).toBeNull();
    expect(route.ogTitle(["index.png"])).toBeNull();
    expect(route.ogTitle(["nope.png"])).toBeNull();
  });

  it("serves a PNG card, and 404 for a page that does not exist", async () => {
    const route = await import("../app/(marketing)/og/[...path]/route");
    const res = await route.GET(new Request(`${BASE}/og/pricing.png`), {
      params: Promise.resolve({ path: ["pricing.png"] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const missing = await route.GET(new Request(`${BASE}/og/nope.png`), {
      params: Promise.resolve({ path: ["nope.png"] }),
    });
    expect(missing.status).toBe(404);
  });

  it("draws with the D21 tokens and local fonts only", () => {
    const card = readFileSync(path.join(webRoot, "app/(marketing)/_lib/og-card.tsx"), "utf8");
    const colours = new Set(card.match(/#[0-9a-f]{3,8}\b/gi));
    expect([...colours].sort()).toEqual(["#151412", "#edebe6"]);
    expect(card).not.toMatch(/https?:\/\//);
  });
});

describe("sign-in and sign-up", () => {
  it("ask search engines not to index them", async () => {
    const { metadata: auth } = await import("../app/(auth)/layout");
    expect(auth.robots).toEqual({ index: false });
    for (const page of ["sign-in", "sign-up"]) {
      const source = readFileSync(path.join(webRoot, `app/(auth)/${page}/page.tsx`), "utf8");
      expect(source, page).not.toMatch(/robots/);
    }
  });
});

describe("home page markdown twin", () => {
  it("is served at /index.md as text/markdown", async () => {
    const { GET } = await import("../app/(marketing)/md/[kind]/[...slug]/route");
    const res = await GET(new Request(`${BASE}/md/pages/index`), {
      params: Promise.resolve({ kind: "pages", slug: ["index"] }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const md = await res.text();
    expect(md).toBe(content.getText("index")!.markdown);
    expect(md.startsWith(`# ${site.siteConfig.tagline}\n`)).toBe(true);
    expect(md).not.toMatch(/\{\{\w+\}\}/);

    const config = readFileSync(path.join(webRoot, "next.config.ts"), "utf8");
    const rule = /source:\s*"\/:page\(([^)]+)\)\.md",\s*destination: "\/md\/pages\/:page"/.exec(
      config,
    );
    expect(rule![1]!.split("|")).toContain("index");
  });

  it("is linked from the home page as its markdown alternate", async () => {
    const { metadata: home } = (await import("../app/(marketing)/page")) as unknown as {
      metadata: { alternates: unknown };
    };
    expect(home.alternates).toEqual({
      canonical: "/",
      types: { "text/markdown": "/index.md" },
    });
  });

  it("says everything the home page says", async () => {
    const decode = (s: string) =>
      s
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;|&#39;/g, "'")
        .replace(/&amp;/g, "&");
    const html = (await renderHome()).replace(/<script[\s\S]*?<\/script>/g, "");
    const fragments = decode(html.replace(/<[^>]+>/g, "\n"))
      .split("\n")
      .map((s) => s.replace(/[`*]/g, "").replace(/\s+/g, " ").trim())
      .filter((s) => s && !/^[,.]$/.test(s))
      // The step numbers are decoration; the markdown numbers its list itself.
      .filter((s) => !/^0\d$/.test(s));
    const md = content
      .getText("index")!
      .markdown.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[`*]/g, "")
      .replace(/\s+/g, " ");
    expect(fragments.length).toBeGreaterThan(30);
    const missing = fragments.filter((f) => !md.includes(f));
    expect(missing, "home page text missing from content/pages/index.md").toEqual([]);
  });
});
