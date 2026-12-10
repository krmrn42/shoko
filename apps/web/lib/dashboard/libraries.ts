import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { readableLibraryIds } from "@shoko/access";
import {
  FREE_LIBRARY_CREATIONS_PER_DAY,
  freeIdentityKey,
  freeOwnerOf,
  freePoolKey,
  SYNC_INTERVAL_MS,
  type SyncFrequency,
} from "@shoko/billing";
import {
  ConnectorError,
  connectionProviders,
  connectionStoppedMessage,
  encryptCredential,
  nameKey,
  refusedCharacter,
  type SourceType,
} from "@shoko/connectors";
import { schema } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";
import { audit, type Tx } from "./audit";
import { ActionError, NotFoundError, ValidationError, type DashboardContext } from "./context";
import { assertGroupsInOrg, ensureEveryoneGroup } from "./groups";
import { addLibraryBlocker, allowedFrequencies, planFor, type PlanName } from "./plan";
import { requireManage, requireMember, requireVerifiedEmail } from "./roles";
import { parseSourceForm, sourceDefinition } from "./sources";

/**
 * Libraries (D2): one connected source each. The source token is encrypted here (D15)
 * and never selected again by the web app: every read below uses `libraryColumns`, which
 * exposes only whether a token exists.
 */

const L = schema.libraries;

/**
 * The status the dashboard shows: `deleting` whenever a deletion was requested (the marker
 * no sync can clear, second security review N2), otherwise the stored status.
 */
const displayStatus = sql<
  (typeof L.status.enumValues)[number]
>`case when ${L.deletionRequestedAt} is not null then 'deleting'::library_status else ${L.status} end`;

export const libraryColumns = {
  id: L.id,
  name: L.name,
  sourceType: L.sourceType,
  sourceConfig: L.sourceConfig,
  syncFrequency: L.syncFrequency,
  status: displayStatus,
  storedBytes: L.storedBytes,
  documentCount: L.documentCount,
  nextSyncAt: L.nextSyncAt,
  lastSyncedAt: L.lastSyncedAt,
  lastError: L.lastError,
  manualSyncAt: L.manualSyncAt,
  createdAt: L.createdAt,
  hasCredential: sql<boolean>`${L.credentialCiphertext} is not null`,
  githubInstallationId: L.githubInstallationId,
  connectionId: L.connectionId,
};

const FREQUENCIES: SyncFrequency[] = ["daily", "hourly", "live"];

function inOrg(ctx: DashboardContext, libraryId: string) {
  return and(eq(L.id, libraryId), eq(L.organizationId, ctx.actor.organizationId));
}

/** Room for GitHub's longest `owner/repo` (39 + 1 + 100), the name of a GitHub library (D25). */
export const MAX_LIBRARY_NAME = 140;

/**
 * The one rule for a library's name, on every path that creates or renames one (the
 * forms, the GitHub checklist, a connection's picker; reviewer L2, PR #45): one line of
 * 1 to 140 characters. Agents read it in `list_libraries` and in front of every search
 * line, so it never holds a line break or an invisible character (`refusedCharacter`, the same
 * rule provider text is cleaned by: the joiners inside emoji and the scripts that spell
 * with them are ordinary writing and stay, issue #52).
 */
export function validateLibraryName(raw: unknown): string {
  const name = String(raw ?? "").trim();
  if (!name) throw new ValidationError({ name: "Enter a name." });
  if (name.length > MAX_LIBRARY_NAME)
    throw new ValidationError({ name: `Use ${MAX_LIBRARY_NAME} characters or fewer.` });
  const refused = refusedCharacter(name);
  if (refused) {
    // Say which character, and where: it is usually one nobody can see (issue #29).
    throw new ValidationError({
      name: `Use one line of visible characters. This name holds ${refused.what} (${refused.codePoint}) ${
        refused.after ? `after "${refused.after}"` : "at its start"
      }: remove it.`,
    });
  }
  return name;
}

/**
 * Which of `names` some library of the organization already goes by (other than
 * `exceptId`). Compared by `nameKey` (issue #29): a name that differs from an existing one
 * only in case or in characters nobody can see is the same name to a person and to an
 * agent, whatever the database's exact-match constraint says.
 */
async function namesTaken(
  db: Pick<DashboardContext["db"], "select">,
  organizationId: string,
  names: string[],
  exceptId?: string,
): Promise<string[]> {
  const existing = await db
    .select({ id: L.id, name: L.name })
    .from(L)
    .where(eq(L.organizationId, organizationId));
  const keys = new Set(existing.filter((row) => row.id !== exceptId).map((r) => nameKey(r.name)));
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = nameKey(name);
    const taken = keys.has(key) || seen.has(key);
    seen.add(key);
    return taken;
  });
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

async function activeRuns(ctx: DashboardContext, libraryIds: string[]) {
  if (libraryIds.length === 0) return new Map<string, "queued" | "running">();
  const rows = await ctx.db
    .select({ libraryId: schema.syncRuns.libraryId, status: schema.syncRuns.status })
    .from(schema.syncRuns)
    .where(
      and(
        eq(schema.syncRuns.organizationId, ctx.actor.organizationId),
        inArray(schema.syncRuns.libraryId, libraryIds),
        inArray(schema.syncRuns.status, ["queued", "running"]),
      ),
    );
  return new Map(rows.map((r) => [r.libraryId, r.status as "queued" | "running"]));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Libraries the actor sees: owners and admins see all of them (including ones being
 * deleted); members see what @shoko/access says they can read.
 */
export async function listLibraries(ctx: DashboardContext) {
  const me = await requireMember(ctx);
  const where = me.isAdmin
    ? eq(L.organizationId, ctx.actor.organizationId)
    : await (async () => {
        const ids = await readableLibraryIds(ctx.db, {
          type: "user",
          id: ctx.actor.userId,
          organizationId: ctx.actor.organizationId,
        });
        return ids.length === 0
          ? sql`false`
          : and(eq(L.organizationId, ctx.actor.organizationId), inArray(L.id, ids));
      })();
  const C = schema.connections;
  const rows = await ctx.db
    .select({ ...libraryColumns, connectionStatus: C.status, connectionProvider: C.provider })
    .from(L)
    .leftJoin(C, and(eq(C.id, L.connectionId), eq(C.organizationId, L.organizationId)))
    .where(where)
    .orderBy(sql`lower(${L.name})`);
  const runs = await activeRuns(
    ctx,
    rows.map((r) => r.id),
  );
  return rows.map(({ connectionStatus, connectionProvider, ...r }) => ({
    ...r,
    ...forReader(me.isAdmin, r.lastError, connectionStatus),
    activeRun: runs.get(r.id) ?? null,
    /**
     * D25: the state of the connection the library is read through, for owners and admins
     * only (a member sees libraries, never connections). Null: no connection.
     */
    connection:
      me.isAdmin && r.connectionId && connectionStatus && connectionProvider
        ? { id: r.connectionId, status: connectionStatus, provider: connectionProvider }
        : null,
  }));
}

export type LibraryRow = Awaited<ReturnType<typeof listLibraries>>[number];

/**
 * What a member reads on a library whose connection stopped (review of PR #58). The
 * connection's own messages tell the reader to press Reconnect or to connect the account
 * again, which only owners and admins can do.
 */
export const STOPPED_FOR_MEMBERS =
  "This library stopped syncing: the connection it is read through needs attention. What was indexed stays searchable. Ask an owner or admin of this organization to reconnect it.";

/**
 * Whether the library's connection lets no sync through (said to everyone: it is why
 * "Next sync" is "Stopped"), and the error text for this reader: owners and admins get
 * the connection's message with its action, members get one that sends them to an admin.
 */
function forReader(
  isAdmin: boolean,
  lastError: string | null,
  connectionStatus: (typeof schema.connections.status.enumValues)[number] | null,
): { stopped: boolean; lastError: string | null } {
  const stopped = connectionStatus !== null && connectionStatus !== "active";
  return { stopped, lastError: stopped && !isAdmin ? STOPPED_FOR_MEMBERS : lastError };
}

/** Null when the library does not exist, is in another organization, or is not readable. */
export async function getLibrary(ctx: DashboardContext, libraryId: string) {
  const me = await requireMember(ctx);
  const C = schema.connections;
  const rows = await ctx.db
    .select({ ...libraryColumns, connectionStatus: C.status, connectionProvider: C.provider })
    .from(L)
    .leftJoin(C, and(eq(C.id, L.connectionId), eq(C.organizationId, L.organizationId)))
    .where(inOrg(ctx, libraryId))
    .limit(1);
  if (!rows[0]) return null;
  const { connectionStatus, connectionProvider, ...stored } = rows[0];
  const shown = forReader(me.isAdmin, stored.lastError, connectionStatus);
  const library = { ...stored, ...shown };
  if (!me.isAdmin) {
    const ids = await readableLibraryIds(ctx.db, {
      type: "user",
      id: ctx.actor.userId,
      organizationId: ctx.actor.organizationId,
    });
    if (!ids.includes(libraryId)) return null;
  }
  const runs = await ctx.db
    .select({
      id: schema.syncRuns.id,
      trigger: schema.syncRuns.trigger,
      kind: schema.syncRuns.kind,
      status: schema.syncRuns.status,
      documentsSeen: schema.syncRuns.documentsSeen,
      documentsAdded: schema.syncRuns.documentsAdded,
      documentsUpdated: schema.syncRuns.documentsUpdated,
      documentsDeleted: schema.syncRuns.documentsDeleted,
      documentsSkipped: schema.syncRuns.documentsSkipped,
      startedAt: schema.syncRuns.startedAt,
      finishedAt: schema.syncRuns.finishedAt,
      createdAt: schema.syncRuns.createdAt,
      error: schema.syncRuns.error,
    })
    .from(schema.syncRuns)
    .where(
      and(
        eq(schema.syncRuns.libraryId, libraryId),
        eq(schema.syncRuns.organizationId, ctx.actor.organizationId),
      ),
    )
    .orderBy(desc(schema.syncRuns.createdAt))
    .limit(10);
  const activeRun = runs.find((r) => r.status === "queued" || r.status === "running");
  const providerLabel = connectionProvider
    ? ((ctx.connectionProviders ?? connectionProviders(ctx.config)).get(connectionProvider)
        ?.label ?? connectionProvider)
    : null;
  const connectionMessages = new Set(
    providerLabel
      ? (["needs_reauth", "removed", "suspended"] as const).map((status) =>
          connectionStoppedMessage(status, providerLabel)!,
        )
      : [],
  );
  return {
    library: { ...library, activeRun: (activeRun?.status as "queued" | "running") ?? null },
    // A member reads no run that tells them to press Reconnect either: any run that failed
    // with one of the connection's messages, the current one or an older one, says what
    // the library says to members.
    runs: runs.map((run) =>
      !me.isAdmin &&
      run.error !== null &&
      (run.error === stored.lastError ? shown.stopped : connectionMessages.has(run.error))
        ? { ...run, error: STOPPED_FOR_MEMBERS }
        : run,
    ),
    canManage: me.can("library.manage"),
    /** When "Sync now" is allowed again (H2 cooldown), or null when it is allowed now. */
    nextManualSyncAt: nextManualSyncAt(
      library.manualSyncAt,
      await planFor(ctx.db, ctx.actor.organizationId),
    ),
  };
}

/** Owners and admins see every library; a member only one they can read (L4). */
async function requireVisibleLibrary(ctx: DashboardContext, libraryId: string) {
  const me = await requireMember(ctx);
  if (me.isAdmin) return;
  const ids = await readableLibraryIds(ctx.db, {
    type: "user",
    id: ctx.actor.userId,
    organizationId: ctx.actor.organizationId,
  });
  if (!ids.includes(libraryId)) throw new NotFoundError("That library");
}

/**
 * Who can read a library, as @shoko/access resolves it for every person and agent in the
 * organization (D16): nothing here decides access, it only asks.
 */
export async function readersOf(ctx: DashboardContext, libraryId: string) {
  await requireVisibleLibrary(ctx, libraryId);
  const orgId = ctx.actor.organizationId;
  const [people, agents, grantedGroups] = await Promise.all([
    ctx.db
      .select({
        userId: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        role: schema.members.role,
      })
      .from(schema.members)
      .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
      .where(eq(schema.members.organizationId, orgId))
      .orderBy(sql`lower(${schema.users.name})`),
    ctx.db
      .select({
        id: schema.agentIdentities.id,
        name: schema.agentIdentities.name,
        status: schema.agentIdentities.status,
      })
      .from(schema.agentIdentities)
      .where(eq(schema.agentIdentities.organizationId, orgId))
      .orderBy(sql`lower(${schema.agentIdentities.name})`),
    ctx.db
      .select({ groupId: schema.libraryGrants.groupId })
      .from(schema.libraryGrants)
      .where(
        and(
          eq(schema.libraryGrants.organizationId, orgId),
          eq(schema.libraryGrants.libraryId, libraryId),
        ),
      ),
  ]);

  const grantedGroupIds = new Set(grantedGroups.map((g) => g.groupId));
  const memberships = await ctx.db
    .select({
      principalType: schema.groupMembers.principalType,
      principalId: schema.groupMembers.principalId,
      groupId: schema.groupMembers.groupId,
      groupName: schema.groups.name,
    })
    .from(schema.groupMembers)
    .innerJoin(
      schema.groups,
      and(
        eq(schema.groups.id, schema.groupMembers.groupId),
        eq(schema.groups.organizationId, schema.groupMembers.organizationId),
      ),
    )
    .where(eq(schema.groupMembers.organizationId, orgId));
  // For the "through" column only. The yes/no comes from readableLibraryIds below.
  const via = (type: "user" | "agent", id: string) =>
    memberships
      .filter(
        (m) => m.principalType === type && m.principalId === id && grantedGroupIds.has(m.groupId),
      )
      .map((m) => m.groupName);

  const readablePeople = [];
  for (const p of people) {
    const ids = await readableLibraryIds(ctx.db, {
      type: "user",
      id: p.userId,
      organizationId: orgId,
    });
    if (!ids.includes(libraryId)) continue;
    const admin = /\b(owner|admin)\b/.test(p.role);
    readablePeople.push({ ...p, through: admin ? [] : via("user", p.userId), byRole: admin });
  }
  const readableAgents = [];
  for (const a of agents) {
    const ids = await readableLibraryIds(ctx.db, {
      type: "agent",
      id: a.id,
      organizationId: orgId,
    });
    if (ids.includes(libraryId)) readableAgents.push({ ...a, through: via("agent", a.id) });
  }
  return { people: readablePeople, agents: readableAgents };
}

/** Groups granted this library, and the organization's other groups (to add). */
export async function libraryGroups(ctx: DashboardContext, libraryId: string) {
  await requireVisibleLibrary(ctx, libraryId);
  const all = await ctx.db
    .select({
      id: schema.groups.id,
      name: schema.groups.name,
      granted: sql<boolean>`exists (select 1 from ${schema.libraryGrants} lg where lg.group_id = "groups"."id" and lg.library_id = ${libraryId})`,
    })
    .from(schema.groups)
    .where(eq(schema.groups.organizationId, ctx.actor.organizationId))
    .orderBy(sql`lower(${schema.groups.name})`);
  return { granted: all.filter((g) => g.granted), available: all.filter((g) => !g.granted) };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export interface CreateLibraryInput {
  sourceType: string;
  values: Record<string, string | undefined>;
  credential?: string;
  name?: string;
  syncFrequency?: string;
  /** Existing groups to grant. */
  groupIds?: string[];
  /** Grant the "Everyone" group, creating it if needed. */
  everyone?: boolean;
}

/**
 * Whether a library of `sourceType` is added here with a pasted token. Never GitHub (D24).
 * A source connected by authorization (Linear, issue #35) only while this server has no
 * client for its provider: production keeps the key form until Linear is switched on, and
 * libraries added with a key keep syncing with it until they are moved (issue #35).
 */
export function takesPastedKey(
  ctx: Pick<DashboardContext, "config" | "connectionProviders">,
  sourceType: string,
): boolean {
  const definition = sourceDefinition(sourceType);
  if (!definition || definition.connect === "github_app") return false;
  if (definition.connect !== "authorization") return true;
  const providers = ctx.connectionProviders ?? connectionProviders(ctx.config);
  return ![...providers.values()].some((p) => p.sourceTypes.includes(definition.type));
}

export async function createLibrary(ctx: DashboardContext, input: CreateLibraryInput) {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  if (sourceDefinition(input.sourceType)?.connect === "github_app") {
    // D24, D25: only through the Shoko GitHub App (createGithubLibraries).
    throw new ValidationError({
      sourceType: "GitHub repositories are added through the Shoko GitHub App.",
    });
  }
  const definition = sourceDefinition(input.sourceType);
  if (definition && !takesPastedKey(ctx, definition.type)) {
    // D25, issue #35: only through its provider's connection and picker
    // (createConnectionLibraries); no key is pasted.
    throw new ValidationError({
      sourceType: `${definition.label} is added by connecting it from Add library, ${definition.label}.`,
    });
  }
  const parsed = parseSourceForm(input.sourceType, input.values, input.credential);
  const name = validateLibraryName(input.name?.trim() || parsed.suggestedName);
  const settings = await librarySettings(ctx, input);

  if (parsed.credential && !ctx.config.tokenEncryption) {
    throw new ActionError(
      "This server cannot store tokens yet. Ask whoever runs it to set TOKEN_ENCRYPTION_KEY.",
    );
  }

  // A wrong token or an unreachable source is refused here, with the source's message,
  // instead of surfacing later as a failed sync.
  await checkSource(ctx, parsed.type, parsed.sourceConfig, parsed.credential);

  const [created] = await insertLibraries(ctx, {
    ...settings,
    libraries: [
      {
        name,
        sourceType: parsed.type,
        sourceConfig: parsed.sourceConfig,
        credential: parsed.credential,
      },
    ],
  });
  return created!;
}

/** Sync frequency (allowed by the plan) and groups (of this organization) from the form. */
export async function librarySettings(
  ctx: DashboardContext,
  input: Pick<CreateLibraryInput, "syncFrequency" | "groupIds" | "everyone">,
) {
  const plan = await planFor(ctx.db, ctx.actor.organizationId);
  const frequency = (input.syncFrequency || "daily") as SyncFrequency;
  if (!FREQUENCIES.includes(frequency))
    throw new ValidationError({ syncFrequency: "Choose how often to sync." });
  if (!allowedFrequencies(plan).includes(frequency)) {
    throw new ValidationError({ syncFrequency: "The free plan syncs once a day." });
  }
  const groupIds = await assertGroupsInOrg(ctx, input.groupIds ?? []);
  return { plan, frequency, groupIds, everyone: Boolean(input.everyone) };
}

export interface NewLibrary {
  name: string;
  sourceType: SourceType;
  sourceConfig: Record<string, unknown>;
  credential: string | null;
  /** D24: the installation and repository of a `github` library. */
  github?: { installationId: number; repositoryId: number };
  /**
   * D25: the connection the library is read through (never together with a credential),
   * and that connection's provider (the schema checks it is, issue #52).
   */
  connection?: { id: string; provider: string };
}

export interface NewLibraries {
  plan: PlanName;
  frequency: SyncFrequency;
  groupIds: string[];
  everyone: boolean;
  libraries: NewLibrary[];
  /**
   * Runs in the transaction, under the plan lock and after the plan checks, before any
   * library is inserted: D24 links the installations there, and refuses repositories
   * that were added meanwhile. Throwing rolls everything back.
   */
  prepare?: (tx: Tx) => Promise<void>;
}

/**
 * Insert checked libraries under the plan's limits, grant them, audit them, queue their
 * first syncs. All or nothing (D25): one transaction, so a selection that does not fit the
 * plan, or one name that is taken, adds no library at all.
 */
export async function insertLibraries(ctx: DashboardContext, input: NewLibraries) {
  const orgId = ctx.actor.organizationId;
  const { plan, frequency, groupIds } = input;
  const count = input.libraries.length;
  if (count === 0) return [];
  const rows = input.libraries.map((given) => {
    const id = crypto.randomUUID();
    // Every creation path ends here, so the name rule holds for all of them.
    const library = { ...given, name: validateLibraryName(given.name) };
    return {
      id,
      library,
      encrypted: library.credential
        ? encryptCredential(library.credential, id, ctx.config.tokenEncryption!)
        : null,
    };
  });
  const names = rows.map((row) => row.library.name);

  try {
    await ctx.db.transaction(async (tx) => {
      // Serialise creates per free allowance (its creator, H2) so two tabs, or two of the
      // same person's organizations, cannot both pass the free limit.
      const lockKey = await freePoolKey(tx, orgId);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`library-create:${lockKey}`}))`);
      const blocker = await addLibraryBlocker(tx, orgId, count);
      if (blocker) throw new ActionError(blocker);
      if (plan === "free") {
        // N3: at most 10 new libraries per person per UTC day on the free plan. Counted in
        // this transaction, so a create that fails gives it back; a deletion does not.
        // F4: "person" is the creator's address identity, so plus-addresses, Gmail dots and
        // a deleted and re-created account share the count.
        const now = new Date();
        const day = now.toISOString().slice(0, 10);
        const owner = await freeOwnerOf(
          tx,
          orgId,
          freeIdentityKey(ctx.config.tokenEncryption?.key),
        );
        const counter = await consumeCounter(tx, {
          key: `library-creates:${day}:${owner.key}`,
          windowMs: 26 * 60 * 60_000,
          max: FREE_LIBRARY_CREATIONS_PER_DAY,
          amount: count,
          now,
        });
        if (!counter.allowed) {
          const left = Math.max(0, FREE_LIBRARY_CREATIONS_PER_DAY - counter.count);
          throw new ActionError(
            left === 0
              ? `The free plan adds up to ${FREE_LIBRARY_CREATIONS_PER_DAY} libraries a day, and you have added that many today (deleted ones count too). Try again after 00:00 UTC.`
              : `The free plan adds up to ${FREE_LIBRARY_CREATIONS_PER_DAY} libraries a day (deleted ones count too), and ${left} ${left === 1 ? "is" : "are"} left today. You selected ${count}. Nothing was added.`,
          );
        }
      }

      await input.prepare?.(tx);
      // The name is what agents see and must be unique in the organization. Checked here
      // so the message can name the library; the unique constraint stays the backstop.
      const taken = await namesTaken(tx, orgId, names);
      if (taken.length > 0) throw new NameTakenError(taken);

      const grants = [...groupIds];
      if (input.everyone) grants.push(await ensureEveryoneGroup(tx, orgId, ctx.actor.userId));
      const unique = [...new Set(grants)];

      for (const { id, library, encrypted } of rows) {
        await tx.insert(L).values({
          id,
          organizationId: orgId,
          name: library.name,
          sourceType: library.sourceType,
          sourceConfig: library.sourceConfig,
          credentialCiphertext: encrypted?.ciphertext ?? null,
          credentialKeyId: encrypted?.keyId ?? null,
          githubInstallationId: library.github?.installationId ?? null,
          githubRepositoryId: library.github?.repositoryId ?? null,
          connectionId: library.connection?.id ?? null,
          connectionProvider: library.connection?.provider ?? null,
          syncFrequency: frequency,
          status: "pending",
          embeddingProvider: ctx.config.embedding.provider,
          embeddingModel: ctx.config.embedding.model,
          embeddingDimensions: ctx.config.embedding.dimensions,
          createdByUserId: ctx.actor.userId,
        });
        if (unique.length > 0) {
          await tx.insert(schema.libraryGrants).values(
            unique.map((groupId) => ({
              organizationId: orgId,
              groupId,
              libraryId: id,
              grantedByUserId: ctx.actor.userId,
            })),
          );
        }
        await audit(
          tx,
          ctx.actor,
          "library.create",
          { type: "library", id },
          {
            name: library.name,
            sourceType: library.sourceType,
            syncFrequency: frequency,
            groupIds: unique,
            ...(library.github
              ? {
                  githubInstallationId: library.github.installationId,
                  githubRepositoryId: library.github.repositoryId,
                }
              : {}),
            ...(library.connection ? { connectionId: library.connection.id } : {}),
          },
        );
      }
    });
  } catch (error) {
    if (error instanceof NameTakenError) {
      throw count === 1
        ? new ValidationError({ name: "A library with that name exists." })
        : new ActionError(
            `${error.names.length === 1 ? "A library" : "Libraries"} named ${error.names.join(", ")} already exist${error.names.length === 1 ? "s" : ""}. Rename or delete ${error.names.length === 1 ? "it" : "them"}, or leave ${error.names.length === 1 ? "that repository" : "those repositories"} out. Nothing was added.`,
          );
    }
    if (isUniqueViolation(error))
      throw new ValidationError({ name: "A library with that name exists." });
    throw error;
  }

  const created = [];
  for (const { id, library } of rows) {
    created.push({ id, name: library.name, queued: await queueSync(ctx, id, "initial") });
  }
  return created;
}

class NameTakenError extends Error {
  constructor(readonly names: string[]) {
    super("library name taken");
  }
}

/**
 * Run the connector's `validate` (D4). Its `ConnectorError` messages are written for the
 * person adding the source, so they are shown as is, on the token field when the source
 * takes one. Anything else (Shoko could not reach the source) is a plain retry message.
 */
async function checkSource(
  ctx: DashboardContext,
  type: SourceType,
  config: Record<string, unknown>,
  credential: string | null,
) {
  if (!ctx.validateSource) return;
  try {
    await ctx.validateSource(type, { config, credential });
  } catch (error) {
    if (error instanceof ConnectorError) {
      if ((error.kind === "auth" || error.kind === "forbidden") && credential !== null) {
        throw new ValidationError({ credential: error.message });
      }
      throw new ActionError(error.message);
    }
    throw new ActionError("Shoko could not reach the source to check it. Try again in a minute.");
  }
}

/** Enqueue a sync; on failure record a plain error on the library instead of throwing. */
async function queueSync(
  ctx: DashboardContext,
  libraryId: string,
  trigger: "initial" | "manual",
): Promise<boolean> {
  try {
    // H2: free-plan syncs may go to their own queue (TASKS_QUEUE_FREE).
    const plan = await planFor(ctx.db, ctx.actor.organizationId);
    await ctx.jobs.enqueueSync({
      organizationId: ctx.actor.organizationId,
      libraryId,
      trigger,
      plan,
    });
    await ctx.db
      .update(L)
      .set({ lastError: null })
      .where(and(inOrg(ctx, libraryId), sql`${L.lastError} = ${QUEUE_ERROR}`));
    return true;
  } catch {
    await ctx.db.update(L).set({ lastError: QUEUE_ERROR }).where(inOrg(ctx, libraryId));
    return false;
  }
}

export const QUEUE_ERROR = "The sync could not be queued. Use Sync now to try again.";

async function loadForWrite(ctx: DashboardContext, libraryId: string) {
  const rows = await ctx.db
    .select({
      id: L.id,
      name: L.name,
      status: displayStatus,
      sourceType: L.sourceType,
      sourceConfig: L.sourceConfig,
      hasCredential: libraryColumns.hasCredential,
      lastSyncedAt: L.lastSyncedAt,
      connectionId: L.connectionId,
    })
    .from(L)
    .where(inOrg(ctx, libraryId))
    .limit(1);
  const library = rows[0];
  if (!library) throw new NotFoundError("That library");
  return library;
}

export async function syncNow(ctx: DashboardContext, libraryId: string) {
  await requireManage(ctx, "library.manage");
  const library = await loadForWrite(ctx, libraryId);
  if (library.status === "deleting") throw new ActionError("This library is being deleted.");
  const runs = await activeRuns(ctx, [libraryId]);
  if (runs.has(libraryId)) throw new ActionError("A sync is already queued or running.");
  // A library whose connection stopped cannot sync: say why here, with the connection's
  // own message, instead of queueing a sync that fails at once and uses up the hourly
  // slot (issue #29). The page disables the button in the same case.
  const stopped = await stoppedConnectionMessage(ctx, libraryId);
  if (stopped) throw new ActionError(stopped);
  const plan = await planFor(ctx.db, ctx.actor.organizationId);
  const slot = await claimManualSync(ctx, libraryId, plan);
  if (!slot.ok) {
    const per = plan === "paid" ? "every 5 minutes" : "once an hour on the free plan";
    throw new ActionError(
      `A library can be synced by hand ${per}. Next possible at ${formatUtc(slot.nextAt)}.`,
    );
  }
  await audit(ctx.db, ctx.actor, "library.sync", { type: "library", id: libraryId });
  const queued = await queueSync(ctx, libraryId, "manual");
  if (!queued) {
    // Give the slot back: nothing was queued.
    await ctx.db.update(L).set({ manualSyncAt: slot.previous }).where(inOrg(ctx, libraryId));
    throw new ActionError(QUEUE_ERROR);
  }
}

/** Why the library's connection lets no sync through; null when it works or there is none. */
async function stoppedConnectionMessage(
  ctx: DashboardContext,
  libraryId: string,
): Promise<string | null> {
  const C = schema.connections;
  const [row] = await ctx.db
    .select({ status: C.status, provider: C.provider })
    .from(L)
    .innerJoin(C, and(eq(C.id, L.connectionId), eq(C.organizationId, L.organizationId)))
    .where(inOrg(ctx, libraryId))
    .limit(1);
  if (!row) return null;
  const providers = ctx.connectionProviders ?? connectionProviders(ctx.config);
  return connectionStoppedMessage(row.status, providers.get(row.provider)?.label ?? row.provider);
}

/** Security review H2: how often "Sync now" (or a new token) may start a sync. */
export const MANUAL_SYNC_COOLDOWN_MS = { free: 60 * 60_000, paid: 5 * 60_000 } as const;

/** When the next manual sync is allowed, or null when it is allowed now. */
export function nextManualSyncAt(
  manualSyncAt: Date | null,
  plan: PlanName,
  now = Date.now(),
): Date | null {
  if (!manualSyncAt) return null;
  const next = manualSyncAt.getTime() + MANUAL_SYNC_COOLDOWN_MS[plan];
  return next > now ? new Date(next) : null;
}

/**
 * Take the library's manual-sync slot: one conditional update, so two clicks (or two
 * instances) cannot both pass. Enforced on the server whatever the page shows.
 */
async function claimManualSync(
  ctx: DashboardContext,
  libraryId: string,
  plan: PlanName,
): Promise<{ ok: true; previous: Date | null } | { ok: false; nextAt: Date }> {
  const now = new Date();
  const [before] = await ctx.db.select({ at: L.manualSyncAt }).from(L).where(inOrg(ctx, libraryId));
  const claimed = await ctx.db
    .update(L)
    .set({ manualSyncAt: now })
    .where(
      and(
        inOrg(ctx, libraryId),
        or(
          isNull(L.manualSyncAt),
          lt(L.manualSyncAt, new Date(now.getTime() - MANUAL_SYNC_COOLDOWN_MS[plan])),
        ),
      ),
    )
    .returning({ id: L.id });
  if (claimed.length > 0) return { ok: true, previous: before?.at ?? null };
  const [row] = await ctx.db.select({ at: L.manualSyncAt }).from(L).where(inOrg(ctx, libraryId));
  return {
    ok: false,
    nextAt: nextManualSyncAt(row?.at ?? now, plan) ?? new Date(now.getTime() + 60_000),
  };
}

function formatUtc(at: Date): string {
  return `${at.toISOString().slice(11, 16)} UTC`;
}

export async function updateLibrary(
  ctx: DashboardContext,
  libraryId: string,
  input: { name?: unknown; syncFrequency?: unknown },
) {
  await requireManage(ctx, "library.manage");
  const library = await loadForWrite(ctx, libraryId);
  if (library.status === "deleting") throw new ActionError("This library is being deleted.");
  const set: Partial<typeof L.$inferInsert> = {};
  if (input.name !== undefined) {
    set.name = validateLibraryName(input.name);
    if ((await namesTaken(ctx.db, ctx.actor.organizationId, [set.name], libraryId)).length > 0) {
      throw new ValidationError({ name: "A library with that name exists." });
    }
  }
  if (input.syncFrequency !== undefined) {
    const frequency = String(input.syncFrequency) as SyncFrequency;
    if (!FREQUENCIES.includes(frequency))
      throw new ValidationError({ syncFrequency: "Choose how often to sync." });
    const plan = await planFor(ctx.db, ctx.actor.organizationId);
    if (!allowedFrequencies(plan).includes(frequency)) {
      throw new ValidationError({ syncFrequency: "The free plan syncs once a day." });
    }
    set.syncFrequency = frequency;
    if (library.lastSyncedAt) {
      set.nextSyncAt = new Date(library.lastSyncedAt.getTime() + SYNC_INTERVAL_MS[frequency]);
    }
  }
  if (Object.keys(set).length === 0) return;
  try {
    await ctx.db.transaction(async (tx) => {
      await tx.update(L).set(set).where(inOrg(ctx, libraryId));
      await audit(
        tx,
        ctx.actor,
        "library.update",
        { type: "library", id: libraryId },
        {
          ...(set.name ? { name: set.name } : {}),
          ...(set.syncFrequency ? { syncFrequency: set.syncFrequency } : {}),
        },
      );
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ValidationError({ name: "A library with that name exists." });
    throw error;
  }
}

/** Replace the stored source token. The new one is encrypted and never shown again. */
export async function replaceCredential(ctx: DashboardContext, libraryId: string, raw: unknown) {
  await requireManage(ctx, "library.manage");
  const library = await loadForWrite(ctx, libraryId);
  if (library.status === "deleting") throw new ActionError("This library is being deleted.");
  if (!sourceDefinition(library.sourceType)?.credential) {
    // GitHub goes through the Shoko app (D24): no token to replace.
    throw new ActionError("This source does not use a token.");
  }
  if (library.connectionId) {
    // D25: read through a connection, whose tokens are the connection's (Reconnect).
    throw new ActionError("This library reads through a connection: reconnect it instead.");
  }
  if (!takesPastedKey(ctx, library.sourceType)) {
    // Issue #35: once Linear connects by authorization here, no new key is taken, for a
    // new library or an existing one. The one added with a key keeps syncing with it until
    // it is moved (the owner's question on #35).
    const label = sourceDefinition(library.sourceType)?.label ?? library.sourceType;
    throw new ActionError(
      `${label} is now connected by authorization, so Shoko takes no new key for it. Connect ${label} from Add library and add the team there.`,
    );
  }
  const token = String(raw ?? "").trim();
  if (!token) throw new ValidationError({ credential: "Paste the new token." });
  if (token.length > 4096 || /\s/.test(token)) {
    throw new ValidationError({ credential: "That does not look like a token." });
  }
  if (!ctx.config.tokenEncryption) {
    throw new ActionError(
      "This server cannot store tokens yet. Ask whoever runs it to set TOKEN_ENCRYPTION_KEY.",
    );
  }
  await checkSource(ctx, library.sourceType, library.sourceConfig, token);
  const encrypted = encryptCredential(token, libraryId, ctx.config.tokenEncryption);
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(L)
      .set({
        credentialCiphertext: encrypted.ciphertext,
        credentialKeyId: encrypted.keyId,
        lastError: null,
      })
      .where(inOrg(ctx, libraryId));
    await audit(tx, ctx.actor, "library.credential_replace", { type: "library", id: libraryId });
  });
  // Sync with the new token so a bad one shows up quickly, unless a manual sync ran
  // recently (the same cooldown as Sync now, H2); then the next scheduled sync uses it.
  const runs = await activeRuns(ctx, [libraryId]);
  if (runs.has(libraryId)) return;
  const plan = await planFor(ctx.db, ctx.actor.organizationId);
  if ((await claimManualSync(ctx, libraryId, plan)).ok) {
    await queueSync(ctx, libraryId, "manual");
  }
}

/**
 * Typed-confirmation delete: mark the library as deleting (agents stop seeing it at once,
 * D16) and ask the worker to drop its index and rows.
 */
export async function deleteLibrary(
  ctx: DashboardContext,
  libraryId: string,
  confirmation: unknown,
) {
  await requireManage(ctx, "library.manage");
  const library = await loadForWrite(ctx, libraryId);
  if (String(confirmation ?? "").trim() !== library.name) {
    throw new ValidationError({ confirmation: "Type the library name exactly." });
  }
  await ctx.db.transaction(async (tx) => {
    // The marker is what access checks, the worker and the tick read; a running sync never
    // writes it (N2). The first request's time is kept.
    await tx
      .update(L)
      .set({
        status: "deleting",
        deletionRequestedAt: sql`coalesce(${L.deletionRequestedAt}, now())`,
      })
      .where(inOrg(ctx, libraryId));
    await audit(
      tx,
      ctx.actor,
      "library.delete",
      { type: "library", id: libraryId },
      { name: library.name },
    );
  });
  try {
    await ctx.jobs.enqueueLibraryDeletion({ organizationId: ctx.actor.organizationId, libraryId });
  } catch {
    throw new ActionError(
      "The library is hidden from agents, but its index could not be queued for deletion. Try again from its page.",
    );
  }
}

/** For a library stuck in "deleting": ask the worker again. */
export async function retryDeletion(ctx: DashboardContext, libraryId: string) {
  await requireManage(ctx, "library.manage");
  const library = await loadForWrite(ctx, libraryId);
  if (library.status !== "deleting") throw new ActionError("This library is not being deleted.");
  await audit(ctx.db, ctx.actor, "library.delete_retry", { type: "library", id: libraryId });
  try {
    await ctx.jobs.enqueueLibraryDeletion({ organizationId: ctx.actor.organizationId, libraryId });
  } catch {
    throw new ActionError("The deletion could not be queued. Try again in a minute.");
  }
}
