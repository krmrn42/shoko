/**
 * List turbopuffer namespaces that no library row owns, and delete them with --apply.
 *
 *   pnpm --filter @shoko/worker orphans            # dry run: lists, deletes nothing
 *   pnpm --filter @shoko/worker orphans --apply    # deletes what the dry run listed
 *
 * Reads DATABASE_URL, TURBOPUFFER_API_KEY and the namespace prefix from the environment
 * (and .env.local). It only looks at namespaces with this environment's prefix, so run it
 * with the database that belongs to the turbopuffer account it points at: against the
 * production account, only with the production database.
 */
import { getConfig } from "@shoko/config";
import { closeDb, getDb } from "@shoko/db";
import { createTurbopufferClient } from "@shoko/search";
import { cleanOrphanNamespaces } from "../src/maintenance/orphan-namespaces";

const apply = process.argv.includes("--apply");
const config = getConfig();
if (!config.turbopuffer) {
  console.error("TURBOPUFFER_API_KEY is not set; nothing to check.");
  process.exit(2);
}
const prefix = config.turbopuffer.namespacePrefix;
const report = await cleanOrphanNamespaces(
  { db: getDb(), client: createTurbopufferClient(config.turbopuffer), prefix },
  { apply },
);
console.log(`Scanned ${report.scanned} namespace(s) with prefix "${prefix}".`);
for (const ns of report.skipped) console.log(`skipped (not a library namespace): ${ns}`);
for (const ns of report.orphans)
  console.log(`${report.deleted.includes(ns) ? "deleted" : "orphan"}: ${ns}`);
console.log(
  apply
    ? `Deleted ${report.deleted.length} orphaned namespace(s).`
    : `${report.orphans.length} orphaned namespace(s). Dry run: nothing deleted; pass --apply to delete them.`,
);
await closeDb();
