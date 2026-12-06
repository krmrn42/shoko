import { chmodSync, writeFileSync } from "node:fs";
import { COUNTS_LOGIN_ROLE, createCountsLogin, formatCounts, readCounts } from "./counts";

/**
 * Issue #248. The connection string always comes on standard input, straight from Secret
 * Manager, and is never printed (kb/infra.md, "Read production counts"):
 *
 *   gcloud secrets versions access latest --secret database-url-readonly --project stillshoko \
 *     | pnpm --silent --filter @shoko/db counts
 *       prints every view of the `counts` schema
 *
 *   gcloud secrets versions access latest --secret database-url --project stillshoko \
 *     | pnpm --silent --filter @shoko/db counts:login <file>
 *       the owner, once: makes the login role and writes its connection string to <file>
 */

export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

const USAGE =
  "Usage: <connection string on stdin> | counts-cli read\n" +
  "       <the owner's connection string on stdin> | counts-cli login <file>";

/** `role` is `counts_agent` in production; tests pass their own (roles are cluster-wide). */
export async function runCountsCli(
  args: string[],
  input: string,
  io: CliIo,
  role = COUNTS_LOGIN_ROLE,
): Promise<number> {
  const url = input.trim();
  const [command, file] = args;
  if (!url || (command !== "read" && command !== "login") || (command === "login" && !file)) {
    io.err(USAGE);
    return 2;
  }
  try {
    if (command === "read") {
      io.out(formatCounts(await readCounts(url)));
      return 0;
    }
    const readerUrl = await createCountsLogin(url, { role });
    writeFileSync(file!, readerUrl, { mode: 0o600 });
    chmodSync(file!, 0o600);
    io.err(
      `Role ready: it reads the counts views and is refused the tables. Its connection string is in ${file}.`,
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

async function stdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const io: CliIo = {
    out: (t) => process.stdout.write(`${t}\n`),
    err: (t) => process.stderr.write(`${t}\n`),
  };
  process.exitCode = await runCountsCli(process.argv.slice(2), await stdin(), io);
}
