import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { COUNTS_LOGIN_ROLE, createCountsLogin, dropCountsLogin, readCounts } from "./counts";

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

/** Writes `text` to `file`, readable by its owner only. */
function writePrivate(file: string, text: string): void {
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/**
 * The owner's step: make the login role and write its connection string to `file` (mode
 * 600). A relative `file` is taken from `cwd`, the directory the owner ran the command in.
 * Before anything changes in the database, the file's folder is made (mode 700) if missing
 * and the file is created empty, so a path that cannot be written stops it there. A file
 * already at `file` is refused and never touched: it may hold the string of a role made
 * before. A failed run removes only the file it created. Should the write still fail once
 * the role is made, the role is dropped: no role is left that was not handed over. `role` is `counts_agent` in production; tests pass their own (roles are
 * cluster-wide), and may pass `write`.
 */
export async function runCountsLogin(
  args: string[],
  input: string,
  io: CliIo,
  options: { cwd: string; role?: string; write?: (file: string, text: string) => void },
): Promise<number> {
  const url = input.trim();
  const [file] = args;
  if (!url || !file || args.length !== 1) {
    io.err(USAGE);
    return 2;
  }
  const target = path.resolve(options.cwd, file);
  const role = options.role ?? COUNTS_LOGIN_ROLE;
  const write = options.write ?? writePrivate;
  let step = "folder";
  try {
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    step = "file";
    // "wx": made by this run or not at all, so a failed run never removes someone else's file.
    writeFileSync(target, "", { mode: 0o600, flag: "wx" });
  } catch (err) {
    io.err(
      step === "file" && (err as { code?: string }).code === "EEXIST"
        ? `${target} already exists, so nothing was changed. It may hold the connection string of a role made before: move it away, or name another file.`
        : `Cannot write ${target}, so nothing was changed: ${(err as Error).message}`,
    );
    return 1;
  }
  let readerUrl: string;
  try {
    readerUrl = await createCountsLogin(url, { role });
  } catch (err) {
    rmSync(target, { force: true });
    io.err(redact(err instanceof Error ? err.message : String(err), url));
    return 1;
  }
  try {
    write(target, readerUrl);
  } catch (err) {
    const dropped = await dropCountsLogin(
      url,
      role,
      `Writing ${target} failed: ${(err as Error).message}`,
      err,
    );
    rmSync(target, { force: true });
    io.err(redact(redact(dropped.message, url), readerUrl));
    return 1;
  }
  io.err(
    `Role ready: it reads the counts views and nothing else. Its connection string is in ${target}.`,
  );
  return 0;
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
