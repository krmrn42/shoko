import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const webRoot = path.resolve(import.meta.dirname, "..");
const appDir = path.join(webRoot, "app");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

import type * as ContentModule from "../app/(marketing)/_lib/content";

let content: typeof ContentModule;

beforeAll(async () => {
  process.chdir(webRoot);
  content = await import("../app/(marketing)/_lib/content");
});

/** Every URL path the app can serve, derived from the file system and content lists. */
function knownRoutes(): { exact: Set<string>; patterns: RegExp[] } {
  const exact = new Set<string>();
  const patterns: RegExp[] = [];
  for (const file of walk(appDir)) {
    const base = path.basename(file);
    if (!/^(page\.tsx|route\.ts)$/.test(base)) continue;
    const segments = path
      .relative(appDir, path.dirname(file))
      .split(path.sep)
      .filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith("_"));
    const route = "/" + segments.join("/");
    if (segments.some((s) => s.startsWith("[")) || route.startsWith("/md/")) {
      if (route === "/docs/[...slug]") {
        for (const s of content.allDocSlugs) exact.add(`/docs/${s}`);
      } else if (route === "/[slug]") {
        for (const s of content.pageSlugs) exact.add(`/${s}`);
      } else if (!route.startsWith("/md/")) {
        patterns.push(new RegExp("^" + route.replace(/\[[^\]]+\]/g, "[^/]+") + "$"));
      }
    } else {
      exact.add(route);
    }
  }
  // Rewritten raw-markdown twins (next.config.ts).
  for (const s of content.allDocSlugs) exact.add(`/docs/${s}.md`);
  for (const s of [...content.pageSlugs, ...content.guideSlugs, "index", "pricing", "connect"]) {
    exact.add(`/${s}.md`);
  }
  return { exact, patterns };
}

function resolves(href: string, routes: ReturnType<typeof knownRoutes>): boolean {
  const clean = href.split("#")[0]!.split("?")[0]!.replace(/\/$/, "") || "/";
  return routes.exact.has(clean) || routes.patterns.some((p) => p.test(clean));
}

/** Internal links written in markdown content. */
function markdownLinks(): { file: string; href: string }[] {
  const out: { file: string; href: string }[] = [];
  for (const file of walk(path.join(webRoot, "content")).filter((f) => f.endsWith(".md"))) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\]\(((?:\{\{web\}\})?\/[^)\s]*)\)/g)) {
      out.push({ file, href: m[1]!.replace("{{web}}", "") });
    }
  }
  return out;
}

/** Internal links written in the marketing TSX and the 404 page. */
function tsxLinks(): { file: string; href: string }[] {
  const files = [
    ...walk(path.join(appDir, "(marketing)")).filter((f) => /\.(tsx|ts)$/.test(f)),
    path.join(appDir, "not-found.tsx"),
  ].filter((f) => !f.includes("_lib") && !f.includes("/md/") && !f.endsWith("route.ts"));
  const out: { file: string; href: string }[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:href[=:]\s*\{?|,\s*)["'](\/[a-z0-9][^"'\s]*|\/)["']/g)) {
      out.push({ file, href: m[1]! });
    }
  }
  return out;
}

describe("marketing site internal links", () => {
  it("finds links to check", () => {
    expect(markdownLinks().length).toBeGreaterThan(20);
    expect(tsxLinks().length).toBeGreaterThan(20);
  });

  it("resolves every link in markdown content", () => {
    const routes = knownRoutes();
    const broken = markdownLinks().filter((l) => !resolves(l.href, routes));
    expect(broken.map((l) => `${path.relative(webRoot, l.file)}: ${l.href}`)).toEqual([]);
  });

  it("resolves every link in pages and components", () => {
    const routes = knownRoutes();
    const broken = tsxLinks().filter((l) => !resolves(l.href, routes));
    expect(broken.map((l) => `${path.relative(webRoot, l.file)}: ${l.href}`)).toEqual([]);
  });

  it("serves every docs page and trust page from a content file", () => {
    for (const slug of content.allDocSlugs) expect(content.getDoc(slug), slug).not.toBeNull();
    for (const slug of content.pageSlugs) expect(content.getPage(slug), slug).not.toBeNull();
    for (const slug of content.guideSlugs) expect(content.getGuide(slug), slug).not.toBeNull();
    expect(content.getText("connect")).not.toBeNull();
    expect(content.getText("pricing")).not.toBeNull();
  });

  it("leaves no unfilled placeholders in content", () => {
    for (const slug of content.allDocSlugs) {
      expect(content.getDoc(slug)!.markdown, slug).not.toMatch(/\{\{\w+\}\}/);
    }
    for (const slug of content.pageSlugs) {
      expect(content.getPage(slug)!.markdown, slug).not.toMatch(/\{\{\w+\}\}/);
    }
    for (const slug of content.guideSlugs) {
      expect(content.getGuide(slug)!.markdown, slug).not.toMatch(/\{\{\w+\}\}/);
    }
  });
});
