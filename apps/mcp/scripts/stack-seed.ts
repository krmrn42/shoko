/**
 * The seed of a local stack (`pnpm stack up`, apps/mcp/scripts/stack.ts): the accounts,
 * organizations, libraries, group, grant, agent and API key an agent needs to click through
 * Shoko, created the way the product creates them. People sign up through Better Auth and
 * open the verification link they were sent; everything else goes through the dashboard
 * operations in apps/web/lib/dashboard. Nothing is inserted behind the product's back
 * except what e2e-local.ts also does: the GitHub installation link (the one step that
 * needs a person on github.com), and the source itself, which is a few documents held in
 * this file and read by the real sync engine into the real index.
 *
 * It refuses a database that is not on this machine, production, and an index that is not
 * the local fake turbopuffer (`seedRefusal`).
 */
import { createAuth } from "@shoko/auth";
import { parseConfig, type Config } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import type { Connector, SourceDocumentRef } from "@shoko/connectors";
import { createDb, schema, type Database } from "@shoko/db";
import type { SyncJob } from "@shoko/jobs";
import type { LibraryIndex } from "@shoko/search";
import { createAgent, createApiKey } from "../../web/lib/dashboard/agents";
import type { DashboardContext } from "../../web/lib/dashboard/context";
import { addGroupMember, createGroup } from "../../web/lib/dashboard/groups";
import { insertLibraries } from "../../web/lib/dashboard/libraries";
import { inviteMember } from "../../web/lib/dashboard/members";
import { deleteOrganization, renameOrganization } from "../../web/lib/dashboard/organization";
import { embeddingPolicy, resolveLibraryIndex } from "../../worker/src/library-index";
import { runSyncSlice } from "../../worker/src/sync/engine";
import { CookieJar, emailSink } from "../test/flow";

export const SEED_PASSWORD = "shoko-dev-password";

export const SEED_ACCOUNTS = {
  owner: "owner@acme.test",
  admin: "admin@acme.test",
  member: "member@acme.test",
  otherOwner: "owner@other.test",
  /** Never registered: the address a sign-up journey uses. */
  unregistered: "new@fresh.test",
} as const;

type Docs = Record<string, string>;

/** Acme's library. `heron` appears only here, `zeppelin` only in the other organization's. */
export const ACME_DOCS: Docs = {
  "README.md":
    "# Acme handbook\n\nHow Acme engineering works. Start with docs/onboarding.md.\nThe project codename is heron.\n",
  "docs/onboarding.md":
    "# Onboarding\n\nOn your first day you get a laptop, access to the repository and a buddy.\nRead the deploy guide before your first on-call shift.\n",
  "docs/deploy.md":
    "# Deploying\n\nEvery merge to main is deployed by the release pipeline.\n\n## Rollback\n\nTo roll back a bad release, run `acme release rollback <version>` and tell the on-call channel.\n",
  "docs/incident-response.md":
    "# Incident response\n\nPage the on-call engineer, open an incident channel, and write the timeline as you go.\nSeverity 1 means customers cannot sign in.\n",
  "src/billing/invoice.ts":
    "export function invoiceTotal(lines: { cents: number }[]): number {\n  // TODO(heron): apply the volume discount\n  return lines.reduce((sum, line) => sum + line.cents, 0);\n}\n",
};

export const OTHER_DOCS: Docs = {
  "notes/roadmap.md":
    "# Roadmap\n\nThe zeppelin launch moves to next quarter.\nNothing here belongs to Acme.\n",
};

export interface SeedEnv {
  DATABASE_URL?: string | undefined;
  NODE_ENV?: string | undefined;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether a URL names this machine. A `host` query parameter overrides the host in pg. */
export function isLocalUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return LOCAL_HOSTS.has(url.hostname) && !url.searchParams.has("host");
  } catch {
    return false;
  }
}

/**
 * Why the seed must not run against this environment, or null when it may. The seed
 * creates accounts with a published password, so it only ever touches a database on this
 * machine and never runs with NODE_ENV=production.
 */
export function seedRefusal(env: SeedEnv): string | null {
  if (env.NODE_ENV === "production") {
    return "The stack seed never runs with NODE_ENV=production.";
  }
  if (!isLocalUrl(env.DATABASE_URL)) {
    return "The stack seed only runs against a database on this machine (localhost).";
  }
  return null;
}

export class SeedRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedRefusedError";
  }
}

export interface SeedResult {
  password: string;
  accounts: typeof SEED_ACCOUNTS;
  apiKey: string;
  acme: { organizationId: string; libraryId: string; groupId: string; agentId: string };
  other: { organizationId: string; libraryId: string };
}

interface Person {
  userId: string;
  email: string;
  organizationId: string;
  headers: Headers;
}

/** A source held in memory, listed and fetched by the sync engine like any connector. */
function staticConnector(docsOf: (repo: string) => Docs): Connector {
  const docs = (config: Record<string, unknown>) => docsOf(String(config.repo));
  return {
    type: "github",
    validate: async () => {},
    list: async (ctx) => ({
      documents: Object.entries(docs(ctx.config)).map(([path, content]): SourceDocumentRef => ({
        sourceId: path,
        path,
        title: path,
        version: "seed",
        bytes: Buffer.byteLength(content),
      })),
      cursor: null,
    }),
    fetch: async (ctx, ref) => {
      const content = docs(ctx.config)[ref.sourceId];
      return content === undefined ? null : { ...ref, content };
    },
  };
}

/**
 * Seed the database named by `env.DATABASE_URL`. `index` is where documents are indexed;
 * by default the index the worker would use with this environment.
 */
export async function seedStack(
  env: Record<string, string | undefined>,
  options: { index?: LibraryIndex } = {},
): Promise<SeedResult> {
  const refusal = seedRefusal(env);
  if (refusal) throw new SeedRefusedError(refusal);
  const config = parseConfig(env);
  const db = createDb({ url: config.database.url, max: 3 });
  try {
    return await seed(config, db, options.index);
  } finally {
    await db.$client.end();
  }
}

async function seed(
  config: Config,
  db: Database,
  givenIndex: LibraryIndex | undefined,
): Promise<SeedResult> {
  const [existing] = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
  if (existing) throw new SeedRefusedError("This database already has accounts; seed a new one.");

  const logger = createLogger("stack-seed", "warn", {}, (line) =>
    process.stderr.write(line + "\n"),
  );
  // The turbopuffer SDK reads TURBOPUFFER_BASE_URL from the process: without it the client
  // would reach the real service.
  const base = process.env.TURBOPUFFER_BASE_URL?.replace("{region}", "local");
  if (!givenIndex && (!config.turbopuffer || !isLocalUrl(base))) {
    throw new SeedRefusedError("The stack seed only indexes into the local fake turbopuffer.");
  }
  const index = givenIndex ?? resolveLibraryIndex(config, db, logger)!;
  const web = config.web.publicUrl;
  const sink = emailSink();
  const auth = createAuth({ config, db, nextjs: false, sendEmail: sink.sendEmail });

  // The first syncs the dashboard queues are run here, by the real engine, at the end.
  const queued: SyncJob[] = [];
  const jobs = {
    enqueueSync: async (job: SyncJob) => void queued.push(job),
    enqueueLibraryDeletion: async () => undefined,
    enqueueConnectionRevocation: async () => undefined,
  };
  const ctxFor = (person: Person, organizationId = person.organizationId): DashboardContext => ({
    db,
    config,
    auth,
    headers: person.headers,
    actor: { userId: person.userId, organizationId },
    jobs,
  });

  /** Sign up, then open the verification link in the same browser, as a person would. */
  async function register(name: string, email: string): Promise<Person> {
    const jar = new CookieJar();
    const signUp = await auth.handler(
      new Request(`${web}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: web },
        body: JSON.stringify({ name, email, password: SEED_PASSWORD }),
      }),
    );
    if (!signUp.ok) throw new Error(`sign-up of ${email} failed: ${signUp.status}`);
    jar.store(signUp);
    const link = sink.outbox
      .filter((m) => m.to === email)
      .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? [])
      .pop();
    if (!link) throw new Error(`no verification email to ${email}`);
    const verified = await auth.handler(
      new Request(link, { redirect: "manual", headers: { Cookie: jar.header() } }),
    );
    jar.store(verified);
    const headers = new Headers({ cookie: jar.header(), origin: web });
    const session = await auth.api.getSession({ headers });
    const organizationId = session?.session.activeOrganizationId;
    if (!session || !organizationId) throw new Error(`verifying ${email} did not sign in`);
    return { userId: session.user.id, email, organizationId, headers };
  }

  /** Invited by `inviter`, accepts, and leaves the personal organization sign-up made. */
  async function joinAs(person: Person, inviter: Person, role: "admin" | "member", name: string) {
    const invitation = await inviteMember(ctxFor(inviter), { email: person.email, role });
    await auth.api.acceptInvitation({
      headers: person.headers,
      body: { invitationId: invitation.id },
    });
    // With one organization left, every new session starts in it.
    await deleteOrganization(ctxFor(person), name);
  }

  async function addLibrary(owner: Person, name: string, installationId: number, grant: string[]) {
    // The link a person's authorization on github.com would create (as e2e-local.ts does).
    await db.insert(schema.githubInstallations).values({
      organizationId: owner.organizationId,
      installationId,
      accountLogin: name.split("/")[0]!,
      accountType: "Organization",
      linkedByUserId: owner.userId,
      linkedByGithubLogin: "stack-seed",
    });
    const [library] = await insertLibraries(ctxFor(owner), {
      plan: "free",
      frequency: "daily",
      groupIds: grant,
      everyone: grant.length === 0,
      libraries: [
        {
          name: name.split("/")[1]!,
          sourceType: "github",
          sourceConfig: { installationId, repositoryId: installationId, repo: name },
          credential: null,
          github: { installationId, repositoryId: installationId },
        },
      ],
    });
    if (!library) throw new Error(`library ${name} was not created`);
    return library.id;
  }

  const owner = await register("Acme Owner", SEED_ACCOUNTS.owner);
  await renameOrganization(ctxFor(owner), "Acme");
  const admin = await register("Acme Admin", SEED_ACCOUNTS.admin);
  await joinAs(admin, owner, "admin", "Acme Admin");
  const member = await register("Acme Member", SEED_ACCOUNTS.member);
  await joinAs(member, owner, "member", "Acme Member");

  // Engineering reads the handbook: the owner, the admin and the agent. The member is only
  // in Everyone, which holds no grant.
  const group = await createGroup(ctxFor(owner), {
    name: "Engineering",
    description: "Reads the handbook.",
  });
  await addGroupMember(ctxFor(owner), group.id, { type: "user", id: owner.userId });
  await addGroupMember(ctxFor(owner), group.id, { type: "user", id: admin.userId });
  const agent = await createAgent(ctxFor(owner), {
    name: "docs-agent",
    description: "The stack's seeded agent.",
    groupIds: [group.id],
  });
  const { key: apiKey } = await createApiKey(ctxFor(owner), agent.id, "stack");
  const acmeLibrary = await addLibrary(owner, "acme/handbook", 1001, [group.id]);

  const otherOwner = await register("Other Owner", SEED_ACCOUNTS.otherOwner);
  await renameOrganization(ctxFor(otherOwner), "Other Co");
  const otherLibrary = await addLibrary(otherOwner, "other/notes", 1002, []);

  const sources: Record<string, Docs> = { "acme/handbook": ACME_DOCS, "other/notes": OTHER_DOCS };
  const connector = staticConnector((repo) => sources[repo] ?? {});
  while (queued.length > 0) {
    const job = queued.shift()!;
    const outcome = await runSyncSlice(
      {
        db,
        logger,
        index,
        connectorFor: () => connector,
        enqueue: async (next) => void queued.push(next),
        encryptionKeys: [],
        // GitHub is not contacted: the library is read from the documents above.
        resolveAccess: async (library) => ({ credential: null, config: library.sourceConfig }),
        embedding: embeddingPolicy(config),
        sliceBudgetMs: 60_000,
      },
      { ...job, trigger: "initial" },
    );
    if (outcome.outcome !== "succeeded" && outcome.outcome !== "continued") {
      throw new Error(`seed sync of ${job.libraryId} ended as ${JSON.stringify(outcome)}`);
    }
  }

  return {
    password: SEED_PASSWORD,
    accounts: SEED_ACCOUNTS,
    apiKey,
    acme: {
      organizationId: owner.organizationId,
      libraryId: acmeLibrary,
      groupId: group.id,
      agentId: agent.id,
    },
    other: { organizationId: otherOwner.organizationId, libraryId: otherLibrary },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // Only the environment the stack passes: no .env file is read here.
  try {
    console.log(JSON.stringify(await seedStack(process.env)));
  } catch (error) {
    console.error(error instanceof SeedRefusedError ? error.message : error);
    process.exit(error instanceof SeedRefusedError ? 2 : 1);
  }
}
