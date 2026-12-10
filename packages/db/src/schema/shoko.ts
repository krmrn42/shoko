import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { accounts, organizations, users } from "./auth";

/**
 * Shoko-owned tables. Conventions:
 * - Every table carries `organization_id`, cascading from `organizations`.
 * - Child rows reference parents by `(id, organization_id)` composite keys, so a row in
 *   org A can never point at a row in org B, enforced by Postgres (research 3.5).
 * - IDs are text UUIDs generated in the app; timestamps are timestamptz.
 */

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const orgId = () =>
  text("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date());
const bytes = (name: string) => bigint(name, { mode: "number" }).notNull().default(0);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const principalType = pgEnum("principal_type", ["user", "agent"]);
export const agentStatus = pgEnum("agent_status", ["active", "disabled"]);
/**
 * D4 launch connectors. Add new sources here (and a migration). `fake` is the reference
 * source of the generic connection flow (issue #30): it exists only where the fake provider
 * is configured, which production refuses (like the `fake` embedding provider).
 */
export const sourceType = pgEnum("source_type", [
  "github",
  "linear",
  "notion",
  "jira",
  "confluence",
  "fake",
]);
/**
 * D25: `needs_reauth` after the provider refused the grant (`invalid_grant`, or a 401 with
 * a fresh token); `suspended` is GitHub's (#31); `removed` once an owner or admin removed
 * the connection (its tokens are revoked and deleted by the worker).
 */
export const connectionStatus = pgEnum("connection_status", [
  "active",
  "needs_reauth",
  "suspended",
  "removed",
]);
/** D5: the only pricing multiplier. "live" runs every 5 minutes until webhooks exist. */
export const syncFrequency = pgEnum("sync_frequency", ["daily", "hourly", "live"]);
export const libraryStatus = pgEnum("library_status", [
  "pending", // created, never synced
  "syncing",
  "ready",
  "error",
  "paused",
  // Display only: set with `libraries.deletion_requested_at`, which is what every check
  // reads (second security review N2).
  "deleting",
  // The plan's storage cap stopped the last sync from adding or growing documents.
  // Deletions and shrinking updates were applied; what is indexed stays searchable.
  "limit_reached",
]);
export const embeddingProvider = pgEnum("embedding_provider", ["voyage", "vertex", "fake"]);
export const syncRunStatus = pgEnum("sync_run_status", [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);
export const syncTrigger = pgEnum("sync_trigger", ["initial", "scheduled", "manual"]);
/**
 * D14a: a full sync lists the whole source and deletes what it did not see; a delta asks
 * the source only for what changed since the last successful sync.
 */
export const syncKind = pgEnum("sync_kind", ["full", "delta"]);
export const plan = pgEnum("plan", ["free", "paid"]);
export const subscriptionState = pgEnum("subscription_state", [
  "active",
  "past_due",
  "canceled",
  "incomplete",
]);
export const actorType = pgEnum("actor_type", ["user", "agent", "system"]);

// ---------------------------------------------------------------------------
// Principals and access (D16, D17)
// ---------------------------------------------------------------------------

export const agentIdentities = pgTable(
  "agent_identities",
  {
    id: id(),
    organizationId: orgId(),
    name: text("name").notNull(),
    description: text("description"),
    status: agentStatus("status").notNull().default("active"),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    unique("agent_identities_id_org_uq").on(t.id, t.organizationId),
    unique("agent_identities_org_name_uq").on(t.organizationId, t.name),
  ],
);

/** `shk_` keys. Only an HMAC-SHA-256 (with server pepper) is stored; shown once. */
export const agentApiKeys = pgTable(
  "agent_api_keys",
  {
    id: id(),
    organizationId: orgId(),
    agentIdentityId: text("agent_identity_id").notNull(),
    name: text("name"),
    keyHash: text("key_hash").notNull(),
    /** First characters, e.g. `shk_AbC1`, for display. */
    start: text("start").notNull(),
    last4: text("last4").notNull(),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("agent_api_keys_key_hash_uq").on(t.keyHash),
    index("agent_api_keys_agent_idx").on(t.agentIdentityId),
    foreignKey({
      name: "agent_api_keys_agent_fk",
      columns: [t.agentIdentityId, t.organizationId],
      foreignColumns: [agentIdentities.id, agentIdentities.organizationId],
    }).onDelete("cascade"),
  ],
);

export const groups = pgTable(
  "groups",
  {
    id: id(),
    organizationId: orgId(),
    name: text("name").notNull(),
    description: text("description"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("groups_id_org_uq").on(t.id, t.organizationId),
    unique("groups_org_name_uq").on(t.organizationId, t.name),
  ],
);

/**
 * Polymorphic membership: (principal_type, principal_id). The generated `user_id` and
 * `agent_identity_id` columns exist only so Postgres can enforce the foreign keys and
 * cascade deletes. Write `principal_type` + `principal_id`; never write the generated
 * columns. Removing a user from an organization deletes their rows through the
 * organization plugin's `afterRemoveMember` hook (see @shoko/auth).
 */
export const groupMembers = pgTable(
  "group_members",
  {
    id: id(),
    organizationId: orgId(),
    groupId: text("group_id").notNull(),
    principalType: principalType("principal_type").notNull(),
    principalId: text("principal_id").notNull(),
    userId: text("user_id").generatedAlwaysAs(
      sql`CASE WHEN principal_type = 'user' THEN principal_id END`,
    ),
    agentIdentityId: text("agent_identity_id").generatedAlwaysAs(
      sql`CASE WHEN principal_type = 'agent' THEN principal_id END`,
    ),
    addedByUserId: text("added_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("group_members_principal_uq").on(t.groupId, t.principalType, t.principalId),
    index("group_members_lookup_idx").on(t.organizationId, t.principalType, t.principalId),
    foreignKey({
      name: "group_members_group_fk",
      columns: [t.groupId, t.organizationId],
      foreignColumns: [groups.id, groups.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "group_members_user_fk",
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "group_members_agent_fk",
      columns: [t.agentIdentityId, t.organizationId],
      foreignColumns: [agentIdentities.id, agentIdentities.organizationId],
    }).onDelete("cascade"),
  ],
);

// ---------------------------------------------------------------------------
// Libraries (D2, D12-D15)
// ---------------------------------------------------------------------------

/**
 * D24: an installation of the Shoko GitHub App that a Shoko organization proved it may use.
 * Written only after the signed-in owner or admin authorized the app on GitHub and the
 * installation appeared in `GET /user/installations` for their user token (never on the
 * strength of the `installation_id` GitHub appends to the setup URL). One row per
 * organization and installation: two organizations can link the same installation, each
 * with its own proof. Rows outlive the person who linked them (like agents' keys, D17);
 * `removed_at` / `suspended_at` record what GitHub (webhook or sync-time check) reported.
 */
export const githubInstallations = pgTable(
  "github_installations",
  {
    id: id(),
    organizationId: orgId(),
    installationId: bigint("installation_id", { mode: "number" }).notNull(),
    accountLogin: text("account_login").notNull(),
    accountType: text("account_type").notNull(),
    linkedByUserId: text("linked_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** The GitHub login whose user token proved access, at the last proof. */
    linkedByGithubLogin: text("linked_by_github_login").notNull(),
    linkedAt: timestamp("linked_at", { withTimezone: true }).defaultNow().notNull(),
    /** The last time a member's user token showed this installation (each library add). */
    verifiedAt: timestamp("verified_at", { withTimezone: true }).defaultNow().notNull(),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    unique("github_installations_installation_org_uq").on(t.installationId, t.organizationId),
    index("github_installations_installation_idx").on(t.installationId),
  ],
);

/**
 * D24: one run of "Install / choose from installed" for a signed-in owner or admin. The row
 * holds the hashed `state` (bound to user, organization and session, single use, 10
 * minutes) and the PKCE verifier until the callback; then the installations and
 * repositories the person's GitHub user token could see (`result`), for 30 minutes. The
 * user token itself is revoked and never stored.
 */
export const githubLinkFlows = pgTable(
  "github_link_flows",
  {
    id: id(),
    organizationId: orgId(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    stateHash: text("state_hash").notNull(),
    codeVerifier: text("code_verifier"),
    /** GitHub's `installation_id` from the setup redirect: a display hint only, never trusted. */
    installationHint: bigint("installation_hint", { mode: "number" }),
    githubLogin: text("github_login"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    /** The state's deadline until the callback, then the result's. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** When the callback used the state (once). */
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("github_link_flows_state_uq").on(t.stateHash),
    index("github_link_flows_expires_idx").on(t.expiresAt),
  ],
);

/**
 * D25, issue #30: one authorization at a provider for one external account (an Atlassian
 * account, a Notion workspace, a Linear workspace; GitHub installations move here in #31).
 * Many per provider per organization; two organizations may connect the same external
 * account, each through its own admin's authorization, and neither sees the other's row.
 * The row belongs to the organization, not to the person who made it (like agents' keys,
 * D17).
 *
 * Tokens are AES-256-GCM ciphertexts under `TOKEN_ENCRYPTION_KEY` (D15), bound to this row
 * and to their kind as additional data (`sealToken` in @shoko/connectors), so a ciphertext
 * copied to another row, or the refresh token put in the access column, does not decrypt.
 * Web writes them at the callback and never selects them; only the worker decrypts.
 */
/** `connections.client_id` of a row stored before the client was recorded (migration 0017). */
export const UNRECORDED_CLIENT = "unrecorded";

export const connections = pgTable(
  "connections",
  {
    id: id(),
    organizationId: orgId(),
    /** The provider descriptor's id (@shoko/connectors `connectionProviders`). */
    provider: text("provider").notNull(),
    /** The account at the provider, read with the token just issued; never from a URL. */
    externalAccountId: text("external_account_id").notNull(),
    displayName: text("display_name").notNull(),
    status: connectionStatus("status").notNull().default("active"),
    /** Granted scopes, space-separated: exactly the provider's fixed read-only set. */
    scopes: text("scopes").notNull().default(""),
    /**
     * Issue #52: the OAuth client (Shoko's app at the provider) the stored grant was issued
     * to, written by web with the tokens. The worker presents the grant only as that
     * client: a worker configured with another client fails loudly and changes nothing,
     * because the provider's `invalid_grant` to a foreign client says nothing about the
     * grant. Always set (issue #29, migration 0017): a row from before the column existed
     * holds `UNRECORDED_CLIENT`, which no client is, and was moved to `needs_reauth`, so
     * its next authorization records the real one.
     */
    clientId: text("client_id").notNull(),
    accessTokenCiphertext: bytea("access_token_ciphertext"),
    refreshTokenCiphertext: bytea("refresh_token_ciphertext"),
    tokenKeyId: text("token_key_id"),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
    /** Sites, cloud ids, workspace name. Never a secret. */
    providerMetadata: jsonb("provider_metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    connectedByUserId: text("connected_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Who authorized at the provider (their login or name there), at the last authorization. */
    connectedByExternalLogin: text("connected_by_external_login"),
    connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
    /** The last time an authorization proved the account (connect or reconnect). */
    verifiedAt: timestamp("verified_at", { withTimezone: true }).defaultNow().notNull(),
    lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),
    /**
     * Set (committed on its own) just before the worker sends the refresh token to the
     * provider and cleared in the transaction that stores the answer. Still set afterwards:
     * the answer was lost (crash, timeout) and the tick retries with the same refresh
     * token inside the provider's reuse window.
     */
    refreshAttemptedAt: timestamp("refresh_attempted_at", { withTimezone: true }),
    lastError: text("last_error"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    /** How often the worker tried to revoke the tokens of a removed connection. */
    revokeAttempts: integer("revoke_attempts").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("connections_id_org_uq").on(t.id, t.organizationId),
    // The target of `libraries_connection_provider_fk`.
    unique("connections_id_org_provider_uq").on(t.id, t.organizationId, t.provider),
    unique("connections_org_provider_account_uq").on(
      t.organizationId,
      t.provider,
      t.externalAccountId,
    ),
    check(
      "connections_token_key_id_ck",
      sql`(${t.accessTokenCiphertext} IS NULL AND ${t.refreshTokenCiphertext} IS NULL) = (${t.tokenKeyId} IS NULL)`,
    ),
    index("connections_refresh_expires_idx")
      .on(t.refreshExpiresAt)
      .where(sql`refresh_token_ciphertext IS NOT NULL`),
  ],
);

/**
 * D25, issue #30: one run of "connect" or "reconnect" for a signed-in owner or admin (the
 * generalisation of `github_link_flows`). The row holds the hashed `state` (bound to user,
 * organization, session and provider, single use, 10 minutes) and the PKCE verifier until
 * the callback; then what the authorization showed (`result`: the account and what can be
 * indexed, never a token) for 30 minutes, for the picker.
 */
export const connectionFlows = pgTable(
  "connection_flows",
  {
    id: id(),
    organizationId: orgId(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    provider: text("provider").notNull(),
    stateHash: text("state_hash").notNull(),
    codeVerifier: text("code_verifier"),
    /**
     * At the start: the connection a reconnect must repair (null for a new connection).
     * After the callback: the connection the authorization created or repaired.
     */
    connectionId: text("connection_id"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    /** The state's deadline until the callback, then the result's. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** When the callback used the state (once). */
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("connection_flows_state_uq").on(t.stateHash),
    index("connection_flows_expires_idx").on(t.expiresAt),
    foreignKey({
      name: "connection_flows_connection_fk",
      columns: [t.connectionId, t.organizationId],
      foreignColumns: [connections.id, connections.organizationId],
    }).onDelete("cascade"),
  ],
);

export const libraries = pgTable(
  "libraries",
  {
    id: id(),
    organizationId: orgId(),
    name: text("name").notNull(),
    sourceType: sourceType("source_type").notNull(),
    /** Non-secret source settings (repo URL, space keys, ...). Shape owned by @shoko/connectors. */
    sourceConfig: jsonb("source_config").$type<Record<string, unknown>>().notNull().default({}),
    /** D15: AES-256-GCM ciphertext of the customer's source token (iv | tag | data). */
    credentialCiphertext: bytea("credential_ciphertext"),
    /** Which encryption key produced the ciphertext, for rotation. */
    credentialKeyId: text("credential_key_id"),
    syncFrequency: syncFrequency("sync_frequency").notNull().default("daily"),
    status: libraryStatus("status").notNull().default("pending"),
    storedBytes: bytes("stored_bytes"),
    documentCount: integer("document_count").notNull().default(0),
    /** D13: recorded per library because switching provider means re-embedding. */
    embeddingProvider: embeddingProvider("embedding_provider").notNull(),
    embeddingModel: text("embedding_model").notNull(),
    embeddingDimensions: integer("embedding_dimensions").notNull().default(512),
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    /**
     * D14a: when the last successful full sync started. Null forces the next sync to be
     * full (never fully synced, or a full re-sync was requested).
     */
    lastFullSyncAt: timestamp("last_full_sync_at", { withTimezone: true }),
    /**
     * D14a: where the next delta starts, written by the worker after each successful sync.
     * Shape owned by apps/worker (sync engine); null means the next sync must be full.
     */
    deltaState: jsonb("delta_state").$type<Record<string, unknown>>(),
    lastError: text("last_error"),
    /**
     * Second security review N2: when someone asked for this library to be deleted (the
     * dashboard's library deletion, or its organization's). The only source of truth for
     * "being deleted": access checks, lists, billing sums, the tick and the worker's
     * deletion all key on it. Written only by deletion requests, never by the sync engine,
     * so a running sync cannot undo it. `status` is set to `deleting` alongside, for display.
     */
    deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
    /** Lease so overlapping syncs cannot run even after queue retries (hosting doc 3.5). */
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    /**
     * Who holds the lease (N2, I-5): a random token per holder (sync slice or deletion).
     * Every lease renewal, release and index write of a slice is conditional on it.
     */
    lockToken: text("lock_token"),
    /** When the last manual sync ("Sync now") was accepted; the cooldown counts from it. */
    manualSyncAt: timestamp("manual_sync_at", { withTimezone: true }),
    /**
     * Security review N7: not searchable since then, because the paid plan ended for
     * non-payment and this library is over the free allowance (set and cleared by the
     * worker's tick; cleared when the organization pays again). `@shoko/access` leaves it
     * out of every read; the tick deletes it at the 30-day step.
     */
    withheldForNonpaymentAt: timestamp("withheld_for_nonpayment_at", { withTimezone: true }),
    /**
     * D24: a `github` library reads one repository through an installation of the Shoko
     * GitHub App linked to this organization (`github_installations`, enforced by the
     * composite foreign key), identified by GitHub's numeric ids. No token is stored.
     */
    githubInstallationId: bigint("github_installation_id", { mode: "number" }),
    githubRepositoryId: bigint("github_repository_id", { mode: "number" }),
    /**
     * D25: the connection this library is read through (`connections`; the composite
     * foreign key keeps it in the library's own organization). Such a library never has a
     * pasted token: the worker reads it with the connection's access token and nothing else.
     */
    connectionId: text("connection_id"),
    /**
     * Issue #52: the provider of that connection (`connections.provider`), stated on the
     * library so the schema can tie a source to its provider: the composite foreign key
     * makes it the connection's own provider, and a check per source says which provider
     * that source is read through. Set exactly when `connectionId` is.
     */
    connectionProvider: text("connection_provider"),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("libraries_id_org_uq").on(t.id, t.organizationId),
    index("libraries_github_installation_idx")
      .on(t.githubInstallationId)
      .where(sql`github_installation_id IS NOT NULL`),
    foreignKey({
      name: "libraries_github_installation_fk",
      columns: [t.githubInstallationId, t.organizationId],
      foreignColumns: [githubInstallations.installationId, githubInstallations.organizationId],
    }),
    check(
      "libraries_github_ids_ck",
      sql`(${t.githubInstallationId} IS NULL) = (${t.githubRepositoryId} IS NULL) AND (${t.githubInstallationId} IS NULL OR (${t.sourceType} = 'github' AND ${t.credentialCiphertext} IS NULL))`,
    ),
    index("libraries_connection_idx")
      .on(t.connectionId)
      .where(sql`connection_id IS NOT NULL`),
    foreignKey({
      name: "libraries_connection_fk",
      columns: [t.connectionId, t.organizationId],
      foreignColumns: [connections.id, connections.organizationId],
    }),
    check(
      "libraries_connection_ck",
      sql`${t.connectionId} IS NULL OR ${t.credentialCiphertext} IS NULL`,
    ),
    foreignKey({
      name: "libraries_connection_provider_fk",
      columns: [t.connectionId, t.organizationId, t.connectionProvider],
      foreignColumns: [connections.id, connections.organizationId, connections.provider],
    }),
    check(
      "libraries_connection_provider_ck",
      sql`(${t.connectionId} IS NULL) = (${t.connectionProvider} IS NULL)`,
    ),
    // The `fake` source is read through a connection of the fake provider and nothing
    // else, and that provider's connections read no other source: such a row can never
    // carry its own base URL and token, nor borrow another provider's (reviewer, PR #45
    // and issue #52). A connector's issue adds the same check for its source and provider.
    check(
      "libraries_fake_connection_ck",
      sql`(${t.sourceType}::text = 'fake') = (COALESCE(${t.connectionProvider}, '') = 'fake')`,
    ),
    // Issue #35: a `linear` library is read through a connection of the Linear provider,
    // and that provider's connections read nothing else. One kind of `linear` row has no
    // connection: one added with a pasted key before, which migration 0026 failed and
    // emptied of its key; no such row may hold a key again.
    check(
      "libraries_linear_connection_ck",
      sql`(COALESCE(${t.connectionProvider}, '') = 'linear') = (${t.sourceType}::text = 'linear' AND ${t.connectionId} IS NOT NULL) AND (${t.sourceType}::text <> 'linear' OR ${t.connectionId} IS NOT NULL OR ${t.credentialCiphertext} IS NULL)`,
    ),
    unique("libraries_org_name_uq").on(t.organizationId, t.name),
    index("libraries_next_sync_idx").on(t.nextSyncAt),
    index("libraries_deletion_requested_idx")
      .on(t.deletionRequestedAt)
      .where(sql`deletion_requested_at IS NOT NULL`),
    check(
      "libraries_credential_key_id_ck",
      sql`(${t.credentialCiphertext} IS NULL) = (${t.credentialKeyId} IS NULL)`,
    ),
  ],
);

/** Group -> library read grant (D17). */
export const libraryGrants = pgTable(
  "library_grants",
  {
    organizationId: orgId(),
    groupId: text("group_id").notNull(),
    libraryId: text("library_id").notNull(),
    grantedByUserId: text("granted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "library_grants_pk", columns: [t.groupId, t.libraryId] }),
    index("library_grants_library_idx").on(t.libraryId),
    foreignKey({
      name: "library_grants_group_fk",
      columns: [t.groupId, t.organizationId],
      foreignColumns: [groups.id, groups.organizationId],
    }).onDelete("cascade"),
    foreignKey({
      name: "library_grants_library_fk",
      columns: [t.libraryId, t.organizationId],
      foreignColumns: [libraries.id, libraries.organizationId],
    }).onDelete("cascade"),
  ],
);

/** Manifest only (path, hash, size) for diffing and billing. Content lives in turbopuffer. */
export const documents = pgTable(
  "documents",
  {
    id: id(),
    organizationId: orgId(),
    libraryId: text("library_id").notNull(),
    /** Stable id in the source (blob path, page id, issue key). turbopuffer `doc_id`. */
    sourceId: text("source_id").notNull(),
    path: text("path").notNull(),
    title: text("title"),
    url: text("url"),
    contentHash: text("content_hash").notNull(),
    /**
     * The source's cheap change detector from the listing (GitHub blob sha, `updatedAt`,
     * page version). Equal version and path means the document is skipped without fetching.
     */
    sourceVersion: text("source_version"),
    /**
     * The sync run whose listing last saw this document. After a complete listing, rows
     * with another value were deleted in the source (D14 full id-diff). No foreign key:
     * runs may be pruned.
     */
    lastSeenRunId: text("last_seen_run_id"),
    bytes: bytes("bytes"),
    chunkCount: integer("chunk_count").notNull().default(0),
    sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }),
    indexedAt: timestamp("indexed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("documents_library_source_uq").on(t.libraryId, t.sourceId),
    index("documents_library_path_idx").on(t.libraryId, t.path),
    foreignKey({
      name: "documents_library_fk",
      columns: [t.libraryId, t.organizationId],
      foreignColumns: [libraries.id, libraries.organizationId],
    }).onDelete("cascade"),
  ],
);

export interface SyncCursor {
  /** Connector-defined resume point. Opaque to everything but the connector. */
  [key: string]: unknown;
}

export const syncRuns = pgTable(
  "sync_runs",
  {
    id: id(),
    organizationId: orgId(),
    libraryId: text("library_id").notNull(),
    trigger: syncTrigger("trigger").notNull(),
    /** D14a: full listing with deletions, or changes only. Decided by the first slice. */
    kind: syncKind("kind").notNull().default("full"),
    status: syncRunStatus("status").notNull().default("queued"),
    cursor: jsonb("cursor").$type<SyncCursor>(),
    /** Number of resumable slices run so far (D14). */
    slices: integer("slices").notNull().default(0),
    documentsSeen: integer("documents_seen").notNull().default(0),
    documentsAdded: integer("documents_added").notNull().default(0),
    documentsUpdated: integer("documents_updated").notNull().default(0),
    documentsDeleted: integer("documents_deleted").notNull().default(0),
    documentsSkipped: integer("documents_skipped").notNull().default(0),
    bytesIngested: bytes("bytes_ingested"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("sync_runs_library_created_idx").on(t.libraryId, t.createdAt),
    // At most one active run per library (hosting doc 3.1).
    uniqueIndex("sync_runs_one_active_uq")
      .on(t.libraryId)
      .where(sql`status IN ('queued', 'running')`),
    foreignKey({
      name: "sync_runs_library_fk",
      columns: [t.libraryId, t.organizationId],
      foreignColumns: [libraries.id, libraries.organizationId],
    }).onDelete("cascade"),
  ],
);

// ---------------------------------------------------------------------------
// Billing (D5, D18)
// ---------------------------------------------------------------------------

/**
 * One row per organization per UTC day (D18). `weighted_gb_days` is the sum of the day's
 * per-library peaks (`library_usage_days`) and is what goes to the Stripe meter once the
 * day has closed. 1 GB = 10^9 bytes.
 */
export const usageDays = pgTable(
  "usage_days",
  {
    organizationId: orgId(),
    day: date("day", { mode: "string" }).notNull(),
    storedBytes: bytes("stored_bytes"),
    ingestedBytes: bytes("ingested_bytes"),
    /** Sum of the day's library peaks of stored GB x weight (daily 1, hourly 1.6, live 2.4). */
    weightedGbDays: numeric("weighted_gb_days", { precision: 14, scale: 6 }).notNull().default("0"),
    reportedToStripeAt: timestamp("reported_to_stripe_at", { withTimezone: true }),
    /** The value sent to the Stripe meter for this day, in weighted GB-days. */
    reportedUnits: numeric("reported_units", { precision: 14, scale: 6 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: "usage_days_pk", columns: [t.organizationId, t.day] })],
);

/**
 * Each library's peak for the day. No foreign key to `libraries`: a library deleted
 * mid-month still counts for the days it was stored, and the bill keeps its name.
 */
export const libraryUsageDays = pgTable(
  "library_usage_days",
  {
    organizationId: orgId(),
    libraryId: text("library_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    libraryName: text("library_name").notNull(),
    /** The frequency the library was billed at (free plans: always daily). */
    syncFrequency: syncFrequency("sync_frequency").notNull(),
    storedBytes: bytes("stored_bytes"),
    weightedGbDays: numeric("weighted_gb_days", { precision: 14, scale: 6 }).notNull().default("0"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: "library_usage_days_pk", columns: [t.libraryId, t.day] }),
    index("library_usage_days_org_day_idx").on(t.organizationId, t.day),
  ],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    organizationId: orgId(),
    plan: plan("plan").notNull().default("free"),
    state: subscriptionState("state").notNull().default("active"),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    /** Stripe's own status (`active`, `past_due`, `unpaid`, ...), kept for support. */
    stripeStatus: text("stripe_status"),
    /** Monthly ceiling the customer set, in US cents. Null = no ceiling. */
    spendCeilingCents: integer("spend_ceiling_cents"),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    /** Start of the Stripe subscription: days that close after it are reported to the meter. */
    paidSince: timestamp("paid_since", { withTimezone: true }),
    /** The subscription ends at `cancel_at` and the organization returns to free. */
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    cancelAt: timestamp("cancel_at", { withTimezone: true }),
    /**
     * Security review I-7: when the subscription ended (Stripe's `ended_at`), so the final
     * partial day can still be reported after the row has gone back to free.
     */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** When the subscription went past due; syncing stops after the grace period. */
    pastDueSince: timestamp("past_due_since", { withTimezone: true }),
    /**
     * Security review N7: the first failed payment of the current delinquency. Unlike
     * `past_due_since` it survives a cancellation for non-payment, because the 14- and
     * 30-day steps count from it. Cleared once the subscription is active again.
     */
    paymentFailedAt: timestamp("payment_failed_at", { withTimezone: true }),
    /**
     * N7: the subscription ended because it was not paid (Stripe cancelled it after failed
     * payments or a dispute, or left it `unpaid`). Libraries over the free allowance then
     * stop being searchable and are later deleted. Null for a voluntary cancellation.
     */
    endedForNonpaymentAt: timestamp("ended_for_nonpayment_at", { withTimezone: true }),
    /** N7: the owners were emailed about that ending (once). */
    nonpaymentNoticeSentAt: timestamp("nonpayment_notice_sent_at", { withTimezone: true }),
    /**
     * Security review F5: the last ending for non-payment. Only invoices paid after it count
     * toward the spending limit's tier, so a defaulted organization starts again from the
     * first tier. Never cleared (unlike `ended_for_nonpayment_at`, which a new subscription
     * clears).
     */
    creditHistorySince: timestamp("credit_history_since", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("subscriptions_org_uq").on(t.organizationId),
    uniqueIndex("subscriptions_stripe_customer_uq").on(t.stripeCustomerId),
    uniqueIndex("subscriptions_stripe_subscription_uq").on(t.stripeSubscriptionId),
  ],
);

/**
 * Paid Stripe invoices that collected usage (security review N7): renewal, threshold and
 * final invoices with an amount, not the Checkout invoice (`subscription_create`, which
 * only carries the $5 paid in advance). Their count per organization sets the spending
 * limit's tier ($50, then $500 after one, then the maximum after three). One row per
 * invoice, so a repeated `invoice.paid` counts once; kept across subscriptions, so an
 * organization that subscribes again keeps its history.
 */
export const billingPaidInvoices = pgTable(
  "billing_paid_invoices",
  {
    stripeInvoiceId: text("stripe_invoice_id").primaryKey(),
    organizationId: orgId(),
    stripeSubscriptionId: text("stripe_subscription_id"),
    billingReason: text("billing_reason"),
    amountPaidCents: integer("amount_paid_cents").notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("billing_paid_invoices_org_idx").on(t.organizationId)],
);

/**
 * Issue #277: the spending-limit email, at most one per owner of a paid organization per
 * billing period; `period_start` is the Stripe period's start. One row per owner who was
 * due it (D32; the state machine is `apps/worker/src/budget-alert-send.ts`):
 * - `sent_at` set: done. Resend took the email, or may have and must not be asked again.
 * - `sent_at` empty: still to send. A tick takes it only when `next_attempt_at` has come,
 *   and moves `next_attempt_at` on (the lease) before it sends, so two ticks never send at
 *   once and a worker that stopped mid-send is replaced later.
 * - `attempt` numbers the Resend idempotency key, first used at `key_used_at` (Resend keeps
 *   it 24 hours). `key_maybe_taken`: a send under it was not answered "not taken", so the
 *   key is never changed. `sending`: a send under it started and was never answered.
 * - `lease_token`: the tick holding the row now; every write after its claim must match it,
 *   so a tick that lost the lease cannot overwrite the one that took it over.
 */
export const budgetAlerts = pgTable(
  "budget_alerts",
  {
    organizationId: orgId(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    attempt: integer("attempt").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    keyUsedAt: timestamp("key_used_at", { withTimezone: true }),
    keyMaybeTaken: boolean("key_maybe_taken").notNull().default(false),
    sending: boolean("sending").notNull().default(false),
    leaseToken: text("lease_token"),
  },
  (t) => [
    primaryKey({ name: "budget_alerts_pk", columns: [t.organizationId, t.periodStart, t.userId] }),
  ],
);

/**
 * Stripe webhook events already processed: idempotency by event id. A system table, so
 * `organization_id` is nullable here (an ignored event may belong to no organization),
 * unlike every tenant table.
 */
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  organizationId: text("organization_id").references(() => organizations.id, {
    onDelete: "set null",
  }),
  /** Stripe's `created` time of the event. */
  eventCreatedAt: timestamp("event_created_at", { withTimezone: true }).notNull(),
  /** What the handler did with it, for support. */
  outcome: text("outcome").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Organization lifecycle and counters (security review H1, H2)
// ---------------------------------------------------------------------------

/**
 * Shoko's own facts about an organization, beside Better Auth's `organizations` row.
 *
 * - `created_by_user_id`: who created it. The free allowance (D6) is pooled across the free
 *   organizations one person created, and a person may create only a few. No foreign key on
 *   purpose: the attribution must survive the user's deletion.
 * - `deletion_requested_at`: the organization is being deleted. Its members, invitations,
 *   keys and connections are already gone and its libraries are `deleting`; the row itself
 *   is removed by the worker once every library's index is deleted (see apps/worker).
 *
 * An organization without a row (created before this table, or by a test fixture) is a
 * live organization with no known creator.
 */
export const organizationStates = pgTable(
  "organization_states",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organizations.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id"),
    deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
    deletionRequestedByUserId: text("deletion_requested_by_user_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("organization_states_created_by_idx").on(t.createdByUserId),
    index("organization_states_deleting_idx")
      .on(t.deletionRequestedAt)
      .where(sql`deletion_requested_at IS NOT NULL`),
  ],
);

/**
 * Fixed-window counters shared by every instance: sign-up and email rate limits, and the
 * global daily budget of free-plan embedding bytes. Global, so no `organization_id`.
 * `consumeCounter` in @shoko/db/counters is the only writer.
 */
export const counters = pgTable(
  "counters",
  {
    key: text("key").primaryKey(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: bigint("count", { mode: "number" }).notNull().default(0),
    /** After this the row is stale and the tick deletes it. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("counters_expires_idx").on(t.expiresAt),
    // Finding every key that starts with a prefix (the checks of one session that are under
    // way, packages/auth server.ts) by index whatever the database's collation: the
    // primary key's index serves `LIKE 'prefix%'` only under the C collation.
    index("counters_key_prefix_idx").using("btree", t.key.op("text_pattern_ops")),
  ],
);

/**
 * Third security review (F1, F2): the browser that signed up. Sign-up sets a first-party
 * HttpOnly cookie holding a random secret and stores only its SHA-256 here, bound to the
 * account and to its password credential. A verification link opened by a browser that
 * presents the secret verifies the address with that password; any other browser is sent
 * to choose a password instead (packages/auth/src/sign-up-proof.ts). The row dies with the
 * account or credential, is replaced by the next sign-up for the address, and is deleted at
 * verification. Per user, so no `organization_id`.
 */
export const signUpProofs = pgTable("sign_up_proofs", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  secretHash: text("secret_hash").notNull(),
  /**
   * SHA-256 of the credential's password hash when the proof was made (review 4, R1/R4):
   * the account row keeps its id when a later sign-up re-claims a never-verified address,
   * so the proof is bound to this exact password, not only to the row.
   */
  credentialDigest: text("credential_digest").notNull(),
  createdAt: createdAt(),
});

/**
 * What Shoko knows of a Google identity of an account beyond Better Auth's `accounts` row
 * (issue #87, D26): the name Google reported when the identity was first seen, so its owner
 * can tell two identities with one address apart in Settings, and when it last signed in.
 * An identity its owner REMOVED keeps a row with `removed_at`: it has no `accounts` row any
 * more and the gate refuses to link it again until the owner allows it (which deletes the
 * row). Per user, so no `organization_id`; dies with the account.
 */
export const googleIdentities = pgTable(
  "google_identities",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Google's `sub`: the same value as `accounts.account_id` of the linked row. */
    googleAccountId: text("google_account_id").notNull(),
    /** As Google reported it, cleaned (text.ts); empty for one linked before this table. */
    name: text("name").notNull().default(""),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("google_identities_user_identity_unique").on(t.userId, t.googleAccountId)],
);

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

/**
 * Who did what to which object: management actions taken in the dashboard (`library.create`,
 * `grant.delete`, `api_key.revoke`, ...). MCP tool calls are NOT recorded here; they are
 * counted in `mcp_tool_days`. Never store tokens, keys or query text here.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    organizationId: orgId(),
    actorType: actorType("actor_type").notNull(),
    actorId: text("actor_id"),
    /** Dotted verb, e.g. `library.create`, `grant.delete`, `api_key.revoke`. */
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    /** For OAuth-connected clients: the client id (CIMD URL or DCR id). */
    oauthClientId: text("oauth_client_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_log_org_created_idx").on(t.organizationId, t.createdAt),
    index("audit_log_target_idx").on(t.targetType, t.targetId),
  ],
);

// ---------------------------------------------------------------------------
// Activation
// ---------------------------------------------------------------------------

/**
 * Successful MCP tool calls, counted per organization, UTC day, tool and principal type
 * (`user` = signed in with OAuth, `agent` = API key). One row per combination, upserted
 * with an increment, so the table grows with the number of days an organization is active,
 * not with the number of calls. It answers "which organizations have had an agent call,
 * when was the first, how many a day" and nothing else: no principal id, no client id, and
 * never query text, patterns, paths or results (the privacy and security pages promise it).
 * `first_call_at` is when the row was created, so min() over an organization is its first
 * call. Written by `recordToolCall` in @shoko/db/tool-calls.
 */
export const mcpToolDays = pgTable(
  "mcp_tool_days",
  {
    organizationId: orgId(),
    day: date("day", { mode: "string" }).notNull(),
    tool: text("tool").notNull(),
    principalType: principalType("principal_type").notNull(),
    calls: bigint("calls", { mode: "number" }).notNull().default(0),
    firstCallAt: timestamp("first_call_at", { withTimezone: true }).notNull(),
    lastCallAt: timestamp("last_call_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({
      name: "mcp_tool_days_pk",
      columns: [t.organizationId, t.day, t.tool, t.principalType],
    }),
  ],
);

/**
 * Issue #376 (D33): each plan's agent throughput, read by the MCP service
 * (`packages/mcp-tools/src/throughput.ts`). A setting, not code: N is changed by updating
 * the row (a data migration), never by a deploy of code. One row per plan, global, so no
 * `organization_id`; a plan without a row has no daily limit.
 *
 * - `daily_operations`: N, the tool calls one team may make in a UTC day before its calls
 *   are paced. Null: no daily limit.
 * - `paced_operations_per_minute`: past N, the team's calls per UTC minute, all its agents
 *   and people together. At most 300, the per-organization burst bucket's sustained rate
 *   (5 a second), so paced is always slower.
 */
export const planLimits = pgTable(
  "plan_limits",
  {
    plan: plan("plan").primaryKey(),
    dailyOperations: integer("daily_operations"),
    pacedOperationsPerMinute: integer("paced_operations_per_minute").notNull().default(10),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "plan_limits_daily_operations_positive",
      sql`${t.dailyOperations} IS NULL OR ${t.dailyOperations} > 0`,
    ),
    check(
      "plan_limits_paced_operations_range",
      sql`${t.pacedOperationsPerMinute} BETWEEN 1 AND 300`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// OAuth access-token revocation (RFC 7009)
// ---------------------------------------------------------------------------

/**
 * Access tokens are self-contained JWTs, so revoking one records its `jti` here until it
 * would have expired anyway; the MCP verifier refuses a token whose `jti` is listed.
 * Not organization-scoped: a token id is globally unique and carries no tenant data.
 * Rows past `expires_at` are useless and are pruned on the next revocation.
 */
export const oauthRevokedAccessTokens = pgTable(
  "oauth_revoked_access_tokens",
  {
    jti: text("jti").primaryKey(),
    clientId: text("client_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("oauth_revoked_access_tokens_expires_idx").on(t.expiresAt)],
);
