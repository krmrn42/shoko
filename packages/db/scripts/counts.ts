import { runCountsCli } from "../src/counts-cli";

/**
 * `pnpm --filter @shoko/db counts` and `counts:login <file>` (issue #248): the connection
 * string on stdin, the rest in `runCountsCli`. Proven end to end by
 * packages/db/test/counts.test.ts, which runs this file.
 */
async function stdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

process.exitCode = await runCountsCli(process.argv.slice(2), await stdin(), {
  out: (t) => process.stdout.write(`${t}\n`),
  err: (t) => process.stderr.write(`${t}\n`),
});
