import { runCountsLogin } from "../src/counts-cli";

/**
 * `pnpm --silent --filter @shoko/db counts:login <file>` (issue #248): the owner's connection
 * string on stdin. pnpm runs this in packages/db; INIT_CWD is where the owner typed it, so a
 * relative <file> lands there. Run end to end by packages/db/test/counts.test.ts.
 */
async function stdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

process.exitCode = await runCountsLogin(
  process.argv.slice(2),
  await stdin(),
  {
    out: (t) => process.stdout.write(`${t}\n`),
    err: (t) => process.stderr.write(`${t}\n`),
  },
  { cwd: process.env.INIT_CWD ?? process.cwd() },
);
