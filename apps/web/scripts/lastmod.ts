/**
 * Dates the public pages whose content changed (issue #79): `pnpm web:lastmod` from the
 * repository root. Rewrites app/(marketing)/_lib/lastmod.json and prints each page it dated.
 * Run it when test/technical-seo.test.ts says a page's content changed, and commit the file.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

const webRoot = path.resolve(import.meta.dirname, "..");
// Content paths are relative to apps/web, as in the running app.
process.chdir(webRoot);

const { lastmodRecord, updateRecord } = await import("../app/(marketing)/_lib/lastmod");
const { marketingPages } = await import("../app/(marketing)/_lib/pages");

const today = new Date().toISOString().slice(0, 10);
const next = updateRecord(lastmodRecord, marketingPages(), today);
writeFileSync(
  path.join(webRoot, "app/(marketing)/_lib/lastmod.json"),
  JSON.stringify(next, null, 2) + "\n",
);

const changed = Object.keys(next).filter((p) => next[p] !== lastmodRecord[p]);
const removed = Object.keys(lastmodRecord).filter((p) => !(p in next));
for (const p of changed) console.log(`dated ${today}: ${p}`);
for (const p of removed) console.log(`removed: ${p}`);
if (changed.length === 0 && removed.length === 0) console.log("every page is dated");
