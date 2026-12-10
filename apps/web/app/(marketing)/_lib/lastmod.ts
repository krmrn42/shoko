/**
 * When each public page's content last changed, for the sitemap's <lastmod> (issue #79).
 *
 * The image is built without git history, so the date cannot come from the last commit at run
 * time. lastmod.json keeps, per page, the date and a hash of the files the page is made from
 * (pages.ts). A test fails when a hash no longer matches its files; `pnpm web:lastmod`
 * (scripts/lastmod.ts) then dates the changed pages today and records their new hashes.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import record from "./lastmod.json";
import type { MarketingPage } from "./pages";

export interface LastmodEntry {
  /** W3C date (YYYY-MM-DD, UTC) the page's content last changed. */
  updated: string;
  /** sourcesHash of the page's files when it was dated. */
  sha256: string;
}

export type LastmodRecord = Record<string, LastmodEntry>;

export const lastmodRecord: LastmodRecord = record;

/** The date a page's content last changed, or undefined for a page with no record. */
export function lastmod(pagePath: string): string | undefined {
  return lastmodRecord[pagePath]?.updated;
}

/**
 * First 16 hex digits of the SHA-256 over each file's path and bytes, relative to apps/web
 * (the working directory of the app, its tests and the script). Throws if a file is missing.
 */
export function sourcesHash(sources: string[]): string {
  const hash = createHash("sha256");
  for (const file of sources) {
    hash.update(`${file}\0`);
    hash.update(readFileSync(path.join(process.cwd(), file)));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * The record for `pages`: an unchanged page keeps its date, a changed or new page is dated
 * `today`, and a page no longer listed is dropped. Keys follow the order of `pages`.
 */
export function updateRecord(
  current: LastmodRecord,
  pages: MarketingPage[],
  today: string,
): LastmodRecord {
  const next: LastmodRecord = {};
  for (const page of pages) {
    const sha256 = sourcesHash(page.sources);
    const entry = current[page.path];
    next[page.path] = entry?.sha256 === sha256 ? entry : { updated: today, sha256 };
  }
  return next;
}
