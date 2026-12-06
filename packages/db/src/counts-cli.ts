import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { COUNTS_LOGIN_ROLE, createCountsLogin, readCounts } from "./counts";

/**
 * Issue #248 (D34). Two entry points, neither of which ever prints a connection string:
 *
 * - `runCountsJob`: the Cloud Run job `counts` (packages/db/scripts/counts-job.ts, in the
 *   worker image). It reads every view with the URL Secret Manager gives it and logs them as
 *   one JSON line, which `release` and `watch` read from Cloud Logging. The URL never reaches
 *   an agent's machine, and the code is the image built from `main`.
 * - `runCountsLogin`: the owner, once (packages/db/scripts/counts-login.ts):
 *
 *     gcloud secrets versions access latest --secret database-url --project stillshoko \
 *       | pnpm --silent --filter @shoko/db counts:login <file>
 */

export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

/** The job: every view of `counts` as one JSON log line. 0 when read, 1 when not. */
export async function runCountsJob(url: string | undefined, io: CliIo): Promise<number> {
  if (!url) {
    io.out(
      JSON.stringify({
        severity: "ERROR",
        message: "counts failed",
        error: "COUNTS_DATABASE_URL is not set",
      }),
    );
    return 1;
  }
  try {
    io.out(JSON.stringify({ severity: "INFO", message: "counts", counts: await readCounts(url) }));
    return 0;
  } catch (err) {
    const error = redact(err instanceof Error ? err.message : String(err), url);
    io.out(JSON.stringify({ severity: "ERROR", message: "counts failed", error }));
    return 1;
  }
}

const USAGE =
  "Usage: <the owner's connection string on stdin> | pnpm --silent --filter @shoko/db counts:login <file>";

/**
 * The owner's step: make the login role and write its connection string to `file` (mode
 * 600). A relative `file` is taken from `cwd`, the directory the owner ran the command in.
 * `role` is `counts_agent` in production; tests pass their own (roles are cluster-wide).
 */
export async function runCountsLogin(
  args: string[],
  input: string,
  io: CliIo,
  options: { cwd: string; role?: string },
): Promise<number> {
  const url = input.trim();
  const [file] = args;
  if (!url || !file || args.length !== 1) {
    io.err(USAGE);
    return 2;
  }
  const target = path.resolve(options.cwd, file);
  try {
    const readerUrl = await createCountsLogin(url, { role: options.role ?? COUNTS_LOGIN_ROLE });
    writeFileSync(target, readerUrl, { mode: 0o600 });
    chmodSync(target, 0o600);
    io.err(
      `Role ready: it reads the counts views and nothing else. Its connection string is in ${target}.`,
    );
    return 0;
  } catch (err) {
    io.err(redact(err instanceof Error ? err.message : String(err), url));
    return 1;
  }
}

/** The message without the connection string or its password, whichever it holds. */
export function redact(message: string, url: string): string {
  let out = message.split(url).join("[connection string]");
  try {
    const password = decodeURIComponent(new URL(url).password);
    if (password) out = out.split(password).join("[password]");
  } catch {
    // Not a URL: only the whole string is removed.
  }
  return out;
}
