import { runCountsJob } from "../src/counts-cli";

/**
 * The Cloud Run job `counts` (infra/counts.tf), bundled into the worker image as
 * db/counts.mjs: reads every view of `counts` as `counts_agent` and logs them as one JSON
 * line. The URL comes from Secret Manager (`database-url-readonly`) and is never printed.
 */
process.exitCode = await runCountsJob(process.env.COUNTS_DATABASE_URL, {
  out: (t) => process.stdout.write(`${t}\n`),
  err: (t) => process.stderr.write(`${t}\n`),
});
