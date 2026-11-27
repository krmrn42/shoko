/**
 * `pnpm stack up | status | mail <address> | down`: a private, realistic Shoko for the
 * worktree it is run from.
 *
 * `up` creates a database named after the worktree in the local Postgres (docker compose),
 * migrates it, starts the fake turbopuffer, web (`next dev`), mcp and worker (`tsx watch`)
 * in the background on free ports, and seeds it (stack-seed.ts). Every vendor is switched
 * off or faked: the index is fake-turbopuffer.ts, embeddings are the fake embedder, email
 * goes to the web app's log (the console fallback), Stripe and the GitHub App are not
 * configured. Sources connected by authorization (D25) are exercised with the fake OAuth
 * provider (fake-oauth.ts): the "Fake provider" tile on Add library. Sign-in with Google
 * (issue #62) runs against the fake Google (fake-google.ts): "Continue with Google" on
 * sign-in and sign-up (`STACK_GOOGLE=off pnpm stack up` starts web without a Google client,
 * as a deployment that has none). No .env file takes part: every variable Shoko reads is set here, blank when
 * the stack does not need it, and a set variable is never overridden by a file.
 *
 * `up --stripe` is the one exception, and opt-in: billing runs against Stripe **test mode**.
 * The test key is read from where stripe-test-key.ts says (a file or a named environment
 * variable, never the command line; anything but a test key is refused) and reaches web and
 * the worker through their environment only. The ids of the standing test-mode objects are
 * looked up, a signing secret is made up for the stack, and web and the worker get a clock
 * that can be moved (fake-clock.mjs, `.stack/clock-offset`) to follow a Stripe test clock.
 * Stripe cannot reach a local stack: scripts/e2e-stripe-test.sh fetches events and posts them.
 *
 * State is in `.stack.json` at the worktree root, logs in `.stack/logs`; both are ignored
 * by git. `down` stops the processes and drops the database.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { sql } from "drizzle-orm";
import { ENV_ALIASES, ENV_FILES } from "@shoko/config";
import { createDb } from "@shoko/db";
import { runMigrations } from "@shoko/db/migrate";
import { isLocalUrl, type SeedResult } from "./stack-seed";
import { StripeStackError, stripeStackEnv } from "./stack-stripe";
import { StripeTestKeyError, readStripeTestKey } from "./stripe-test-key";

const ROOT = (() => {
  let dir = import.meta.dirname;
  while (!existsSync(join(dir, "pnpm-workspace.yaml"))) dir = dirname(dir);
  return dir;
})();
const STATE_FILE = join(ROOT, ".stack.json");
const LOGS = join(ROOT, ".stack", "logs");
/** Milliseconds web and the worker add to the real time (`up --stripe`); empty is none. */
const CLOCK_FILE = join(ROOT, ".stack", "clock-offset");
const CLOCK_SHIM = join(import.meta.dirname, "fake-clock.mjs");
/** The server `docker compose up -d` starts; the stack only ever creates databases on it. */
const POSTGRES =
  process.env.STACK_POSTGRES_URL ?? "postgres://shoko:shoko@localhost:55432/postgres";

/** `<worktree folder>_<hash of its path>`: two worktrees never share a name. */
const NAME = (() => {
  const folder = basename(ROOT)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30);
  return `${folder || "shoko"}_${createHash("sha256").update(ROOT).digest("hex").slice(0, 6)}`;
})();
const DATABASE = `shoko_stack_${NAME}`;

const SERVICES = ["turbopuffer", "oauth", "google", "web", "mcp", "worker"] as const;
type ServiceName = (typeof SERVICES)[number];

interface State {
  name: string;
  database: string;
  databaseUrl: string;
  urls: Record<ServiceName, string>;
  /** Process group leaders. */
  pids: Record<ServiceName, number>;
  logs: string;
  /** What the apps and the seed run with (local throwaway secrets). */
  env: Record<string, string>;
  seed?: SeedResult;
  /** Present when started with `--stripe`: Stripe test mode and a movable clock. */
  stripe?: { account: string; clockFile: string };
}

class StackError extends Error {}
const USAGE = "Usage: pnpm stack up [--stripe] | status | mail <address> | down";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function readState(): State | null {
  return existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, "utf8")) as State) : null;
}

function writeState(state: State) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

async function admin(statement: string) {
  if (!isLocalUrl(POSTGRES)) throw new StackError("STACK_POSTGRES_URL must be on localhost.");
  const db = createDb({ url: POSTGRES, max: 1 });
  try {
    await db.execute(sql.raw(statement));
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    if (cause?.code === "ECONNREFUSED") {
      throw new StackError("Postgres is not running on localhost:55432: docker compose up -d");
    }
    throw error;
  } finally {
    await db.$client.end();
  }
}

const dropDatabase = () => admin(`DROP DATABASE IF EXISTS "${DATABASE}" WITH (FORCE)`);

// ---------------------------------------------------------------------------
// Ports and processes
// ---------------------------------------------------------------------------

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, () => server.close(() => resolve(true)));
  });
}

/**
 * Six neighbouring free ports. The first candidate comes from the worktree's name, so a
 * worktree usually gets the same ports again and two worktrees rarely try the same ones.
 */
async function freePorts(): Promise<number[]> {
  const start = parseInt(createHash("sha256").update(NAME).digest("hex").slice(0, 6), 16) % 1600;
  for (let i = 0; i < 1600; i++) {
    const base = 20_000 + ((start + i) % 1600) * 6;
    const ports = [base, base + 1, base + 2, base + 3, base + 4, base + 5];
    if ((await Promise.all(ports.map(portFree))).every(Boolean)) return ports;
  }
  throw new StackError("No free ports between 20000 and 29599.");
}

/** Whether `pid` is a process this stack started (its environment names the stack). */
function ours(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const environ = `/proc/${pid}/environ`;
  if (!existsSync(environ)) return true;
  try {
    return readFileSync(environ, "utf8").split("\0").includes(`SHOKO_STACK=${NAME}`);
  } catch {
    return false;
  }
}

async function stopProcesses(state: State) {
  const groups = Object.values(state.pids).filter(ours);
  const signal = (name: NodeJS.Signals) => {
    for (const pid of groups) {
      try {
        process.kill(-pid, name);
      } catch {
        // Already gone.
      }
    }
  };
  const alive = () =>
    groups.some((pid) => {
      try {
        process.kill(-pid, 0);
        return true;
      } catch {
        return false;
      }
    });
  signal("SIGTERM");
  for (let i = 0; i < 50 && alive(); i++) await sleep(100);
  if (alive()) signal("SIGKILL");
}

function start(
  service: ServiceName,
  cwd: string,
  command: string[],
  env: NodeJS.ProcessEnv,
): number {
  const out = openSync(join(LOGS, `${service}.log`), "w");
  const child = spawn(command[0]!, command.slice(1), {
    cwd: join(ROOT, cwd),
    env,
    detached: true,
    stdio: ["ignore", out, out],
  });
  closeSync(out);
  child.unref();
  if (!child.pid) throw new StackError(`could not start ${service}`);
  return child.pid;
}

const HEALTH: Record<ServiceName, string> = {
  turbopuffer: "/local/v1/namespaces",
  oauth: "/",
  google: "/",
  web: "/api/health",
  mcp: "/health",
  worker: "/health",
};

async function healthy(state: State, service: ServiceName): Promise<boolean> {
  try {
    const url = state.urls[service].replace("/{region}", "") + HEALTH[service];
    return (await fetch(url, { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}

async function waitHealthy(state: State, services: readonly ServiceName[], seconds: number) {
  const deadline = Date.now() + seconds * 1000;
  for (const service of services) {
    while (!(await healthy(state, service))) {
      if (!ours(state.pids[service]) || Date.now() > deadline) {
        const log = join(LOGS, `${service}.log`);
        const tail = readFileSync(log, "utf8").split("\n").slice(-15).join("\n");
        throw new StackError(`${service} did not become healthy (${log}):\n${tail}`);
      }
      await sleep(250);
    }
  }
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/**
 * The environment of every stack process: this shell's, then every variable Shoko knows
 * set to its value in .env.example (blank for every vendor key), then the stack's own. A
 * set variable, blank included, is never overridden by a .env file, so neither the shell
 * nor a file can bring in a real key.
 */
function stackEnv(own: Record<string, string>): NodeJS.ProcessEnv {
  const keysOf = (file: string) => {
    const path = join(ROOT, file);
    return existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
  };
  const env: NodeJS.ProcessEnv = { ...process.env };
  const local = ENV_FILES.flatMap((file) => Object.keys(keysOf(file)));
  for (const key of [...Object.values(ENV_ALIASES).flat(), ...local]) env[key] = "";
  delete env.TEST_DATABASE_URL;
  return { ...env, ...keysOf(".env.example"), ...own, SHOKO_STACK: NAME };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function summary(state: State): string {
  const seed = state.seed;
  const lines = [
    `Stack ${state.name}`,
    `  web       ${state.urls.web}`,
    `  mcp       ${state.urls.mcp}/mcp`,
    `  worker    ${state.urls.worker}`,
    `  provider  ${state.urls.oauth} (fake OAuth provider: revoke or expire its grants here)`,
    // Not with STACK_GOOGLE=off: web then has no Google client and nothing leads there.
    state.env.GOOGLE_CLIENT_ID
      ? `  google    ${state.urls.google} (fake Google: Continue with Google on sign-in leads here)`
      : "  google    off (STACK_GOOGLE=off: web has no Google client)",
    `  database  ${state.databaseUrl}`,
    `  logs      ${state.logs}`,
  ];
  if (state.stripe) {
    lines.push(
      `  stripe    test mode, account ${state.stripe.account}; no webhooks arrive by themselves`,
      `  clock     ${state.stripe.clockFile} (milliseconds added to the time in web and worker)`,
    );
  }
  if (seed) {
    lines.push(
      `  password  ${seed.password} (every account)`,
      `  accounts  ${Object.values(seed.accounts).slice(0, 4).join(", ")}`,
      `  sign-up   ${seed.accounts.unregistered} (not registered)`,
      `  api key   ${seed.apiKey} (agent docs-agent, reads Acme's handbook)`,
    );
  }
  return lines.join("\n");
}

async function running(state: State): Promise<boolean> {
  const checks = await Promise.all(
    SERVICES.map(async (s) => ours(state.pids[s]) && (await healthy(state, s))),
  );
  return checks.every(Boolean);
}

async function up(withStripe: boolean) {
  const previous = readState();
  if (previous) {
    const sameKind = Boolean(previous.stripe) === withStripe;
    if (sameKind && previous.seed && (await running(previous))) {
      console.log(`${summary(previous)}\nAlready running.`);
      return;
    }
    console.log(
      sameKind
        ? "The previous stack is not healthy: starting a new one."
        : `The running stack is ${previous.stripe ? "with" : "without"} Stripe: starting a new one.`,
    );
    await down();
  }
  // Before anything is created: a missing or refused key stops here.
  const stripe = withStripe ? await stripeStackEnv(readStripeTestKey(process.env).key) : null;
  await dropDatabase();
  await admin(`CREATE DATABASE "${DATABASE}"`);
  mkdirSync(LOGS, { recursive: true });

  const [tpuf, web, mcp, worker, oauth, google] = (await freePorts()) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const databaseUrl = POSTGRES.replace(/\/[^/]*$/, `/${DATABASE}`);
  const googleClient = {
    FAKE_GOOGLE_URL: `http://localhost:${google}`,
    GOOGLE_CLIENT_ID: "shoko-stack.apps.googleusercontent.test",
    GOOGLE_CLIENT_SECRET: randomBytes(24).toString("hex"),
  };
  const own = {
    NODE_ENV: "development",
    LOG_LEVEL: "info",
    NEXT_TELEMETRY_DISABLED: "1",
    DATABASE_URL: databaseUrl,
    WEB_PUBLIC_URL: `http://localhost:${web}`,
    MCP_PUBLIC_URL: `http://localhost:${mcp}`,
    WORKER_URL: `http://localhost:${worker}`,
    BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
    API_KEY_PEPPER: randomBytes(32).toString("base64"),
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    TOKEN_ENCRYPTION_KEY_ID: "k1",
    WORKER_SHARED_SECRET: randomBytes(24).toString("hex"),
    EMBEDDING_PROVIDER: "fake",
    // The SDK reads TURBOPUFFER_BASE_URL and substitutes {region}.
    TURBOPUFFER_API_KEY: "offline-fake",
    TURBOPUFFER_BASE_URL: `http://127.0.0.1:${tpuf}/{region}`,
    // D25: the fake OAuth provider (fake-oauth.ts); web and the worker are its client.
    FAKE_OAUTH_URL: `http://localhost:${oauth}`,
    FAKE_OAUTH_CLIENT_ID: "shoko-stack",
    FAKE_OAUTH_CLIENT_SECRET: randomBytes(24).toString("hex"),
    // Issue #62: the fake Google (fake-google.ts); web is its client, unless STACK_GOOGLE=off.
    ...(process.env.STACK_GOOGLE === "off"
      ? { FAKE_GOOGLE_URL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }
      : googleClient),
    ...(stripe ? { ...stripe.settings, SHOKO_FAKE_CLOCK_FILE: CLOCK_FILE } : {}),
  };
  const env = stackEnv(own);
  // The key and the clock go to web and the worker only, and never into `.stack.json`.
  const billed: NodeJS.ProcessEnv = stripe
    ? {
        ...env,
        ...stripe.secret,
        NODE_OPTIONS: `${env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(CLOCK_SHIM).href}`.trim(),
      }
    : env;
  if (stripe) writeFileSync(CLOCK_FILE, "");
  await runMigrations(databaseUrl);

  const state: State = {
    name: NAME,
    database: DATABASE,
    databaseUrl,
    urls: {
      turbopuffer: own.TURBOPUFFER_BASE_URL,
      oauth: own.FAKE_OAUTH_URL,
      google: googleClient.FAKE_GOOGLE_URL,
      web: own.WEB_PUBLIC_URL,
      mcp: own.MCP_PUBLIC_URL,
      worker: own.WORKER_URL,
    },
    pids: {
      turbopuffer: start(
        "turbopuffer",
        "apps/mcp",
        [process.execPath, "--import", "tsx", "scripts/fake-turbopuffer.ts"],
        { ...env, PORT: String(tpuf) },
      ),
      oauth: start(
        "oauth",
        "apps/mcp",
        [process.execPath, "--import", "tsx", "scripts/fake-oauth.ts"],
        {
          ...env,
          PORT: String(oauth),
          FAKE_OAUTH_REDIRECT_URI: `${own.WEB_PUBLIC_URL}/api/connections/fake/callback`,
        },
      ),
      google: start(
        "google",
        "apps/mcp",
        [process.execPath, "--import", "tsx", "scripts/fake-google.ts"],
        {
          ...env,
          ...googleClient,
          PORT: String(google),
          FAKE_GOOGLE_REDIRECT_URI: `${own.WEB_PUBLIC_URL}/api/auth/callback/google`,
        },
      ),
      web: start("web", "apps/web", ["pnpm", "exec", "next", "dev", "--port", String(web)], billed),
      mcp: start("mcp", "apps/mcp", ["pnpm", "exec", "tsx", "watch", "src/main.ts"], {
        ...env,
        PORT: String(mcp),
      }),
      worker: start("worker", "apps/worker", ["pnpm", "exec", "tsx", "watch", "src/main.ts"], {
        ...billed,
        PORT: String(worker),
      }),
    },
    logs: LOGS,
    env: own,
    ...(stripe ? { stripe: { account: stripe.objects.account, clockFile: CLOCK_FILE } } : {}),
  };
  writeState(state);

  try {
    await waitHealthy(state, ["turbopuffer", "oauth", "google"], 60);
    // The seed runs while the apps start: it needs only the database and the index.
    const seedLog = openSync(join(LOGS, "seed.log"), "w");
    const seeded = spawnSync(process.execPath, ["--import", "tsx", "scripts/stack-seed.ts"], {
      cwd: join(ROOT, "apps/mcp"),
      env,
      stdio: ["ignore", "pipe", seedLog],
      encoding: "utf8",
    });
    closeSync(seedLog);
    if (seeded.status !== 0) {
      throw new StackError(`The seed failed: see ${join(LOGS, "seed.log")}`);
    }
    state.seed = JSON.parse(seeded.stdout.trim().split("\n").pop()!) as SeedResult;
    writeState(state);
    await waitHealthy(state, ["web", "mcp", "worker"], 180);
  } catch (error) {
    await stopProcesses(state);
    await dropDatabase();
    rmSync(STATE_FILE, { force: true });
    throw error;
  }
  console.log(summary(state));
}

async function status() {
  const state = readState();
  if (!state) throw new StackError("No stack in this worktree: pnpm stack up");
  console.log(summary(state));
  let ok = true;
  for (const service of SERVICES) {
    const up = ours(state.pids[service]) && (await healthy(state, service));
    ok &&= up;
    console.log(`  ${up ? "running" : "DOWN   "}   ${service}`);
  }
  if (!ok) throw new StackError("The stack is not healthy: pnpm stack down, then pnpm stack up");
}

/** The latest email the web app sent to `address`: its subject and the links in it. */
async function mail(address: string | undefined) {
  if (!address) throw new StackError("Usage: pnpm stack mail <address>");
  const state = readState();
  if (!state) throw new StackError("No stack in this worktree: pnpm stack up");
  const log = join(state.logs, "web.log");
  const latest = () => {
    let found: { subject: string; text: string } | undefined;
    for (const line of readFileSync(log, "utf8").split("\n")) {
      if (!line.includes("email (console fallback)")) continue;
      try {
        const message = JSON.parse(line.slice(line.indexOf("{"))) as {
          to: string;
          subject: string;
          text: string;
        };
        if (message.to.toLowerCase() === address.toLowerCase()) found = message;
      } catch {
        // Not a whole line yet.
      }
    }
    return found;
  };
  // The web app sends after it answers the form, so the email may be a moment behind.
  let message = latest();
  for (let i = 0; i < 40 && !message; i++) {
    await sleep(250);
    message = latest();
  }
  if (!message) throw new StackError(`No email to ${address} in ${log}`);
  console.log(`Subject: ${message.subject}`);
  for (const link of message.text.match(/https?:\/\/\S+/g) ?? []) console.log(link);
}

async function down() {
  const state = readState();
  if (state) await stopProcesses(state);
  await dropDatabase();
  rmSync(STATE_FILE, { force: true });
  console.log(`Stopped; database ${DATABASE} dropped.`);
}

const [command, argument] = process.argv.slice(2);
const commands: Record<string, () => Promise<void>> = {
  up: () => {
    if (argument && argument !== "--stripe") throw new StackError(USAGE);
    return up(argument === "--stripe");
  },
  status,
  down,
  mail: () => mail(argument),
};
try {
  const run = command ? commands[command] : undefined;
  if (!run) throw new StackError(USAGE);
  await run();
} catch (error) {
  const expected =
    error instanceof StackError ||
    error instanceof StripeTestKeyError ||
    error instanceof StripeStackError;
  if (!expected) throw error;
  console.error(error.message);
  process.exit(1);
}
