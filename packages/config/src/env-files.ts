import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";

/**
 * Local development env files, loaded from the repository root.
 *
 * Precedence: real process environment > `.env.local` > `.env`. A variable that is
 * already set (even to an empty string) is never overwritten, so a blank line in
 * `.env.local` masks a value in `.env`. The owner keeps real service keys in `.env`;
 * Shoko's own local values live in `.env.local` (scripts/dev-env.mjs writes it).
 *
 * In containers neither file exists and this is a no-op.
 */
export const ENV_FILES = [".env.local", ".env"] as const;

function findRepoRoot(start: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

let loaded = false;

export function loadLocalEnvFiles(
  cwd: string = process.cwd(),
  target: Record<string, string | undefined> = process.env,
): string[] {
  if (target === process.env) {
    if (loaded) return [];
    loaded = true;
  }
  const root = findRepoRoot(cwd);
  if (!root) return [];
  const used: string[] = [];
  for (const name of ENV_FILES) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    const values = parseEnv(readFileSync(file, "utf8"));
    for (const [key, value] of Object.entries(values)) {
      if (target[key] === undefined) target[key] = value;
    }
    used.push(file);
  }
  return used;
}
