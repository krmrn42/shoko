import { and, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import {
  assertGrantedScopes,
  authorizationUrl,
  boundedIdentity,
  boundedResources,
  connectionFailureMessages,
  nameKey,
  tagAtEnd,
  withoutBrackets,
  connectionProviders,
  exchangeAuthorizationCode,
  OAuthFlowError,
  pkceChallenge,
  providerLabel,
  randomToken,
  revokeToken,
  sealToken,
  sha256Hex,
  type ConnectionIdentity,
  type ConnectionLibrary,
  type ConnectionProvider,
  type ConnectionResource,
  type TokenSet,
} from "@shoko/connectors";
import { schema } from "@shoko/db";
import { lockConnection } from "@shoko/db/connections";
import { consumeCounter } from "@shoko/db/counters";
import { audit, type Tx } from "../dashboard/audit";
import { ActionError, ValidationError, type DashboardContext } from "../dashboard/context";
import { insertLibraries, librarySettings, MAX_LIBRARY_NAME } from "../dashboard/libraries";
import { addLibraryBlocker, planFor } from "../dashboard/plan";
import { requireManage, requireVerifiedEmail } from "../dashboard/roles";

/**
 * D25, issue #30: connecting a provider account to a Shoko organization by authorization,
 * for every provider with a descriptor (`connectionProviders`). The GitHub App flow
 * (`lib/github/link.ts`, D24) is the pattern; the argument is the same, in order:
 *
 * 1. Only an owner or admin with a verified address starts a flow, a limited number of
 *    times. Nothing in the request chooses where the browser is sent or comes back to:
 *    the provider, its endpoints, the scopes and the redirect URI are fixed per provider.
 * 2. The browser goes to the provider with PKCE (S256) and a random 256-bit `state`. Only
 *    the state's SHA-256 is stored, bound to the person, their organization, their Better
 *    Auth session and the provider, for 10 minutes, usable once.
 * 3. The callback consumes the state before anything else. Unknown, used, expired, issued
 *    to another person, session, organization or provider: refused without a single
 *    request to the provider. Then the code is exchanged (verifier, client secret), and
 *    the grant must hold exactly the provider's read-only scopes.
 * 4. Nothing in the redirect is trusted as identity: the external account is read from the
 *    provider with the token just issued. A reconnect must show the same account.
 * 5. The tokens are stored only as ciphertext bound to the connection's row
 *    (`sealToken`), written under the connection's lock so a worker refreshing at the
 *    same moment cannot overwrite them with older ones. Web never selects them again.
 * 6. What the authorization showed (the account, what can be indexed; never a token) is
 *    kept 30 minutes for the picker, for the same person, session and organization only.
 * 7. Whatever fails after the exchange, the tokens Shoko did not keep are revoked at the
 *    provider, and the browser gets a fixed message code, never provider or user text.
 */

const STATE_TTL_MS = 10 * 60_000;
const RESULT_TTL_MS = 30 * 60_000;
/** Authorization starts: per person in 10 minutes, per organization in an hour. */
const STARTS_PER_USER = { max: 10, windowMs: 10 * 60_000 };
const STARTS_PER_ORGANIZATION = { max: 30, windowMs: 60 * 60_000 };
/** Most resources kept for the picker, and most libraries one submission may add. */
const MAX_RESOURCES = 1000;
export const MAX_RESOURCES_PER_SUBMISSION = 100;

const F = schema.connectionFlows;
const C = schema.connections;
const L = schema.libraries;

/** Fixed messages for the flow's failures; routes pass only the code in a redirect. */
export const CONNECTION_MESSAGES = {
  not_configured: "This Shoko server is not set up for that source, so it cannot be connected.",
  start_again: "That authorization is not valid any more. Start again.",
  denied: "The authorization was cancelled. Nothing was connected.",
  exchange_failed:
    "The provider did not confirm the authorization (it may have expired). Start again.",
  scope_mismatch:
    "The provider granted a different access than the read-only access Shoko asks for, so nothing was connected and the authorization was withdrawn. Start again.",
  token_refused:
    "The provider did not accept the authorization it had just given. Nothing was connected. Start again.",
  different_account:
    "You authorized a different account than the one this connection belongs to, so nothing was changed. Only the account it was connected with (its Connected by line names it) can reconnect it or add libraries through it. To use your own account, connect it from its tile as a new connection.",
  unavailable: "The provider could not be reached. Try again in a minute.",
  too_many: "Too many authorizations were started. Wait a few minutes and try again.",
  cross_site: "Start connecting from Add library in Shoko.",
  at_limit:
    "This organization cannot add another library right now, so nothing new was connected. Connections you already have can still be reconnected or removed.",
  forbidden: "Only owners and admins can connect sources.",
  verify_email: "Verify your email address first: open the link we sent you.",
} as const;
export type ConnectionErrorCode = keyof typeof CONNECTION_MESSAGES;

export class ConnectionError extends ActionError {
  constructor(readonly code: ConnectionErrorCode) {
    super(CONNECTION_MESSAGES[code]);
    this.name = "ConnectionError";
  }
}

/** Where a failed step sends the browser: "Add library" with a fixed message code. */
export function connectionErrorTarget(code: ConnectionErrorCode): string {
  return `/app/libraries/new?connection_error=${code}`;
}

/** Where a finished authorization sends the browser: the picker for that flow. */
export function connectionPickerTarget(flowId: string): string {
  return `/app/libraries/new/connection?flow=${flowId}`;
}

/**
 * Where an authorization that repaired a stopped connection sends the browser: the
 * libraries, which is where the person sees them sync again, whether they pressed
 * Reconnect on a library, on the list or on the connection (issue #29). The URL carries
 * only the flow's id: the page shows the notice when that flow, of this person, session
 * and organization, recorded a repair (`repairedFlow`), and reads every name from the
 * database.
 */
export function connectionRepairedTarget(flowId: string): string {
  return `/app/libraries?reconnected=${flowId}`;
}

/**
 * The connection a flow repaired, or null: when the flow is not this person's (user,
 * organization, session), expired, did not repair anything, or its connection is not
 * working now. So the "Reconnected" notice cannot be produced by typing a URL with the id
 * of a connection that never stopped (review of PR #58).
 */
export async function repairedFlow(
  ctx: DashboardContext,
  flowId: string,
  now = new Date(),
): Promise<string | null> {
  await requireManage(ctx, "library.manage");
  if (!/^[0-9a-f-]{36}$/.test(flowId)) return null;
  const sessionId = await sessionIdOf(ctx);
  const [flow] = await ctx.db
    .select({ connectionId: F.connectionId })
    .from(F)
    .innerJoin(C, and(eq(C.id, F.connectionId), eq(C.organizationId, F.organizationId)))
    .where(
      and(
        eq(F.id, flowId),
        eq(F.userId, ctx.actor.userId),
        eq(F.organizationId, ctx.actor.organizationId),
        eq(F.sessionId, sessionId),
        gt(F.expiresAt, now),
        sql`${F.result}->>'repaired' = 'true'`,
        eq(C.status, "active"),
      ),
    )
    .limit(1);
  return flow?.connectionId ?? null;
}

/** What the notice says about the repaired connection's libraries, by their number. */
export function repairedText(libraries: number): string {
  if (libraries === 0) return "No library is read through it yet.";
  return `${libraries === 1 ? "Its library syncs" : `Its ${libraries} libraries sync`} again; nothing was re-indexed from scratch.`;
}

/** The message for a code from the URL; null for anything that is not one of ours. */
export function connectionErrorMessage(code: string | undefined): string | null {
  if (!code || !Object.hasOwn(CONNECTION_MESSAGES, code)) return null;
  return CONNECTION_MESSAGES[code as ConnectionErrorCode];
}

/**
 * Whether the browser says this navigation started in Shoko (or was typed): a start that
 * another site triggered (a link or a redirect there) is refused. Browsers that send no
 * `Sec-Fetch-Site` are let through; the state bound to the session still protects the
 * callback.
 */
export function startedFromShoko(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}

export function providersOf(ctx: DashboardContext): ReadonlyMap<string, ConnectionProvider> {
  return ctx.connectionProviders ?? connectionProviders(ctx.config);
}

function providerOf(ctx: DashboardContext, providerId: string): ConnectionProvider {
  const provider = providersOf(ctx).get(providerId);
  if (!provider) throw new ConnectionError("not_configured");
  return provider;
}

/** The one redirect URI registered at the provider: the canonical host, a fixed path. */
export function connectionCallbackUrl(ctx: DashboardContext, providerId: string): string {
  return `${ctx.config.web.publicUrl}/api/connections/${providerId}/callback`;
}

async function sessionIdOf(ctx: DashboardContext): Promise<string> {
  if (ctx.actor.sessionId) return ctx.actor.sessionId;
  const session = await ctx.auth.api.getSession({ headers: ctx.headers });
  if (!session || session.user.id !== ctx.actor.userId) throw new ConnectionError("start_again");
  return session.session.id;
}

function encryptionKey(ctx: DashboardContext) {
  if (!ctx.config.tokenEncryption) throw new ConnectionError("not_configured");
  return ctx.config.tokenEncryption;
}

/**
 * Start an authorization: returns the provider URL to send the browser to. With
 * `connectionId`, the flow is a reconnect of that connection of this organization.
 */
export async function startConnection(
  ctx: DashboardContext,
  providerId: string,
  options: { connectionId?: string | null | undefined; now?: Date } = {},
): Promise<string> {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  const provider = providerOf(ctx, providerId);
  encryptionKey(ctx);
  const sessionId = await sessionIdOf(ctx);
  const now = options.now ?? new Date();
  const orgId = ctx.actor.organizationId;

  let connectionId: string | null = null;
  let repair = false;
  if (options.connectionId) {
    const [target] = await ctx.db
      .select({ id: C.id, status: C.status, clientId: C.clientId })
      .from(C)
      .where(
        and(
          eq(C.id, options.connectionId),
          eq(C.organizationId, orgId),
          eq(C.provider, provider.id),
        ),
      )
      .limit(1);
    // Missing and another organization's answer alike.
    if (!target) throw new ConnectionError("start_again");
    connectionId = target.id;
    // Stopped, or holding a grant of another client than this server's (a client changed
    // on purpose): no sync can read through it until it is authorized again.
    repair = target.status !== "active" || target.clientId !== provider.client.id;
  }

  // Connecting exists to add libraries. An organization that cannot add one (plan limit,
  // unpaid) gets no new authorization: Shoko holds no grant it cannot use. Repairing a
  // connection that cannot be read through is not adding one, and stays possible.
  // Authorizing a working connection again only lists what it could add, so it is refused
  // like a new one (issue #52). The page hides the tiles and "Add libraries" in the same
  // cases, so what it offers and what the URL answers agree.
  if (!repair && (await addLibraryBlocker(ctx.db, orgId))) {
    throw new ConnectionError("at_limit");
  }

  for (const [key, limit] of [
    [`connection-start:user:${ctx.actor.userId}`, STARTS_PER_USER],
    [`connection-start:org:${orgId}`, STARTS_PER_ORGANIZATION],
  ] as const) {
    const counter = await consumeCounter(ctx.db, { key, ...limit, now });
    if (!counter.allowed) throw new ConnectionError("too_many");
  }

  // Expired flows go here and in the worker's tick.
  await ctx.db.delete(F).where(lt(F.expiresAt, now));
  const state = randomToken();
  const verifier = provider.pkce ? randomToken() : null;
  await ctx.db.insert(F).values({
    organizationId: orgId,
    userId: ctx.actor.userId,
    sessionId,
    provider: provider.id,
    stateHash: sha256Hex(state),
    codeVerifier: verifier,
    connectionId,
    expiresAt: new Date(now.getTime() + STATE_TTL_MS),
  });
  return authorizationUrl(provider, {
    redirectUri: connectionCallbackUrl(ctx, provider.id),
    state,
    codeChallenge: verifier ? pkceChallenge(verifier) : null,
  });
}

/**
 * Use the state up, once, and only for the person, organization, session and provider it
 * was issued to. One conditional update: a replay, a second tab or another browser finds
 * nothing, and an attempt by anyone else does not spend the owner's state.
 */
async function consumeState(
  ctx: DashboardContext,
  provider: ConnectionProvider,
  state: string,
  now: Date,
) {
  if (!state || state.length > 200) throw new ConnectionError("start_again");
  const sessionId = await sessionIdOf(ctx);
  const [flow] = await ctx.db
    .update(F)
    .set({ usedAt: now })
    .where(
      and(
        eq(F.stateHash, sha256Hex(state)),
        isNull(F.usedAt),
        gt(F.expiresAt, now),
        eq(F.userId, ctx.actor.userId),
        eq(F.organizationId, ctx.actor.organizationId),
        eq(F.sessionId, sessionId),
        eq(F.provider, provider.id),
      ),
    )
    .returning();
  if (!flow) throw new ConnectionError("start_again");
  return flow;
}

const forgetVerifier = (ctx: DashboardContext, flowId: string) =>
  ctx.db.update(F).set({ codeVerifier: null }).where(eq(F.id, flowId));

/** The provider sent the browser back with `error` (the person cancelled): spend the state. */
export async function cancelConnection(
  ctx: DashboardContext,
  providerId: string,
  state: string,
  now = new Date(),
): Promise<void> {
  await requireManage(ctx, "library.manage");
  const provider = providerOf(ctx, providerId);
  const flow = await consumeState(ctx, provider, state, now).catch(() => null);
  if (flow) await forgetVerifier(ctx, flow.id);
}

/** What the flow keeps for the picker. Never a token. */
interface FlowResult {
  identity: Pick<ConnectionIdentity, "externalAccountId" | "displayName" | "externalLogin">;
  resources: ConnectionResource[];
  /** This authorization repaired a connection that had stopped. */
  repaired?: true;
}

function failureCode(error: OAuthFlowError): ConnectionErrorCode {
  switch (error.reason) {
    case "exchange_failed":
    case "scope_mismatch":
    case "token_refused":
      return error.reason;
    default:
      // invalid_grant cannot come from an exchange; client_refused is Shoko's own fault.
      return "unavailable";
  }
}

/**
 * The callback: consume the state, exchange the code, read the account with the new
 * token, store the connection. Returns the flow id the picker reads.
 */
export async function completeConnection(
  ctx: DashboardContext,
  providerId: string,
  input: { code: string; state: string; iss?: string | null | undefined; now?: Date },
): Promise<string> {
  return (await finishConnection(ctx, providerId, input)).flowId;
}

export interface FinishedConnection {
  flowId: string;
  connectionId: string;
  /** The authorization repaired a connection that had stopped (and how many libraries resume). */
  repaired: { libraries: number } | null;
}

/** As `completeConnection`, also saying whether a stopped connection was repaired. */
export async function finishConnection(
  ctx: DashboardContext,
  providerId: string,
  input: { code: string; state: string; iss?: string | null | undefined; now?: Date },
): Promise<FinishedConnection> {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  const provider = providerOf(ctx, providerId);
  const key = encryptionKey(ctx);
  const now = input.now ?? new Date();
  if (!input.code || input.code.length > 2048) throw new ConnectionError("start_again");
  const flow = await consumeState(ctx, provider, input.state, now);
  // From here the state is spent, whatever happens.
  if (
    (provider.pkce && !flow.codeVerifier) ||
    // RFC 9207: an authorization response from another issuer is a mix-up attempt.
    (provider.issuer && input.iss && input.iss !== provider.issuer)
  ) {
    await forgetVerifier(ctx, flow.id);
    throw new ConnectionError("start_again");
  }

  const http = ctx.providerHttp ?? {};
  let tokens: TokenSet;
  try {
    tokens = await exchangeAuthorizationCode(
      provider,
      {
        code: input.code,
        redirectUri: connectionCallbackUrl(ctx, provider.id),
        codeVerifier: flow.codeVerifier,
      },
      http,
    );
  } catch (error) {
    await forgetVerifier(ctx, flow.id);
    if (error instanceof OAuthFlowError) throw new ConnectionError(failureCode(error));
    throw error;
  }

  try {
    assertGrantedScopes(provider, tokens.scopes);
    // Everything the provider says about itself is bounded and made one line before it is
    // stored or shown (reviewer L2): names reach library names, which agents read.
    const identity = boundedIdentity(await provider.identity(tokens.accessToken, http));
    if (!identity) throw new OAuthFlowError("unavailable", "identity without a usable account id");
    const resources = boundedResources(
      (await provider.resources(tokens.accessToken, http)).slice(0, MAX_RESOURCES),
    );
    const stored = await ctx.db.transaction((tx) =>
      storeConnection(tx, ctx, provider, {
        tokens,
        identity,
        key,
        now,
        reconnect: flow.connectionId,
      }),
    );
    const result: FlowResult = {
      identity: {
        externalAccountId: identity.externalAccountId,
        displayName: identity.displayName,
        externalLogin: identity.externalLogin,
      },
      resources,
      ...(stored.wasStopped ? { repaired: true as const } : {}),
    };
    await ctx.db
      .update(F)
      .set({
        codeVerifier: null,
        connectionId: stored.id,
        result: result as unknown as Record<string, unknown>,
        expiresAt: new Date(now.getTime() + RESULT_TTL_MS),
      })
      .where(eq(F.id, flow.id));
    await resumeLibraries(ctx, stored.resumed);
    return {
      flowId: flow.id,
      connectionId: stored.id,
      repaired: stored.wasStopped ? { libraries: stored.resumed.length } : null,
    };
  } catch (error) {
    await forgetVerifier(ctx, flow.id);
    // Shoko keeps nothing of this authorization, so it withdraws it at the provider.
    await withdraw(provider, tokens, http);
    if (error instanceof OAuthFlowError) throw new ConnectionError(failureCode(error));
    throw error;
  }
}

/** Best effort: revoke tokens Shoko decided not to keep. */
async function withdraw(
  provider: ConnectionProvider,
  tokens: TokenSet,
  http: NonNullable<DashboardContext["providerHttp"]>,
): Promise<void> {
  try {
    if (tokens.refreshToken)
      await revokeToken(provider, tokens.refreshToken, "refresh_token", http);
    await revokeToken(provider, tokens.accessToken, "access_token", http);
  } catch {
    // The tokens are dropped either way; an access token expires on its own.
  }
}

/**
 * Insert the connection, or replace the tokens of the row this organization already has
 * for the same external account (one row per organization, provider and account). A
 * reconnect names the row it repairs and must show that row's account.
 */
async function storeConnection(
  tx: Tx,
  ctx: DashboardContext,
  provider: ConnectionProvider,
  input: {
    tokens: TokenSet;
    identity: ConnectionIdentity;
    key: NonNullable<DashboardContext["config"]["tokenEncryption"]>;
    now: Date;
    reconnect: string | null;
  },
): Promise<{ id: string; resumed: string[]; wasStopped: boolean }> {
  const { tokens, identity, key, now } = input;
  const orgId = ctx.actor.organizationId;
  const sameAccount = and(
    eq(C.organizationId, orgId),
    eq(C.provider, provider.id),
    eq(C.externalAccountId, identity.externalAccountId),
  );
  if (input.reconnect) {
    const [target] = await tx
      .select({ externalAccountId: C.externalAccountId })
      .from(C)
      .where(and(eq(C.id, input.reconnect), eq(C.organizationId, orgId)))
      .limit(1);
    // Removed meanwhile, or the person chose another account at the provider.
    if (!target) throw new ConnectionError("start_again");
    if (target.externalAccountId !== identity.externalAccountId) {
      throw new ConnectionError("different_account");
    }
  }
  const sealed = (id: string) => ({
    accessTokenCiphertext: sealToken(tokens.accessToken, id, "access", key),
    refreshTokenCiphertext: tokens.refreshToken
      ? sealToken(tokens.refreshToken, id, "refresh", key)
      : null,
    tokenKeyId: key.keyId,
    accessExpiresAt:
      tokens.expiresInMs === null ? null : new Date(now.getTime() + tokens.expiresInMs),
    refreshExpiresAt: refreshExpiry(provider, tokens, now),
  });
  const details = {
    displayName: identity.displayName,
    status: "active" as const,
    // Whose grant these tokens are (issue #52): the worker presents them only as this client.
    clientId: provider.client.id,
    scopes: (tokens.scopes ?? provider.scopes).join(" "),
    providerMetadata: identity.metadata,
    connectedByUserId: ctx.actor.userId,
    connectedByExternalLogin: identity.externalLogin,
    verifiedAt: now,
    lastError: null,
    refreshAttemptedAt: null,
    removedAt: null,
    revokeAttempts: 0,
  };
  const metadata = {
    provider: provider.id,
    account: identity.displayName,
    externalLogin: identity.externalLogin,
  };

  const id = crypto.randomUUID();
  const inserted = await tx
    .insert(C)
    .values({
      id,
      organizationId: orgId,
      provider: provider.id,
      externalAccountId: identity.externalAccountId,
      connectedAt: now,
      ...details,
      ...sealed(id),
    })
    .onConflictDoNothing({ target: [C.organizationId, C.provider, C.externalAccountId] })
    .returning({ id: C.id });
  if (inserted.length > 0) {
    await audit(tx, ctx.actor, "connection.connect", { type: "connection", id }, metadata);
    return { id, resumed: [], wasStopped: false };
  }

  const [existing] = await tx.select({ id: C.id }).from(C).where(sameAccount).limit(1);
  if (!existing) throw new ConnectionError("start_again");
  // The worker may be refreshing this connection right now: wait for it, then replace.
  await lockConnection(tx, existing.id);
  // Read again under the lock: the worker's revocation deletes a removed row nothing
  // references, and may have done so while this waited. Then nothing is stored, the
  // transaction rolls back and the new grant is withdrawn (reviewer's observation).
  const [before] = await tx
    .select({ status: C.status })
    .from(C)
    .where(and(eq(C.id, existing.id), eq(C.organizationId, orgId)))
    .limit(1);
  if (!before) throw new ConnectionError("start_again");
  await tx
    .update(C)
    .set({ ...details, ...sealed(existing.id) })
    .where(and(eq(C.id, existing.id), eq(C.organizationId, orgId)));
  // Libraries that stopped because of the connection (and only those) may sync again.
  const resumed = await tx
    .update(L)
    .set({
      status: sql`case when ${L.lastSyncedAt} is null then 'pending'::library_status else 'ready'::library_status end`,
      lastError: null,
      nextSyncAt: now,
    })
    .where(
      and(
        eq(L.connectionId, existing.id),
        eq(L.organizationId, orgId),
        isNull(L.deletionRequestedAt),
        inArray(L.lastError, connectionFailureMessages(provider.label)),
      ),
    )
    .returning({ id: L.id });
  await audit(
    tx,
    ctx.actor,
    "connection.reconnect",
    { type: "connection", id: existing.id },
    metadata,
  );
  return {
    id: existing.id,
    resumed: resumed.map((r) => r.id),
    wasStopped: before.status !== "active",
  };
}

/** When the refresh token stops working, as far as the provider or its descriptor says. */
export function refreshExpiry(
  provider: Pick<ConnectionProvider, "refreshTokenTtlMs">,
  tokens: Pick<TokenSet, "refreshToken" | "refreshExpiresInMs">,
  now: Date,
): Date | null {
  if (!tokens.refreshToken) return null;
  const ttl = tokens.refreshExpiresInMs ?? provider.refreshTokenTtlMs;
  return ttl === null ? null : new Date(now.getTime() + ttl);
}

/** Queue a sync for each resumed library; the tick picks up whatever could not be queued. */
async function resumeLibraries(ctx: DashboardContext, libraryIds: string[]): Promise<void> {
  if (libraryIds.length === 0) return;
  const plan = await planFor(ctx.db, ctx.actor.organizationId);
  for (const libraryId of libraryIds) {
    try {
      await ctx.jobs.enqueueSync({
        organizationId: ctx.actor.organizationId,
        libraryId,
        trigger: "scheduled",
        plan,
      });
    } catch {
      // `next_sync_at` is now: the tick enqueues it.
    }
  }
}

/**
 * What a name's tag may say about a resource, best first: the provider's own hint (a
 * parent, a path), then the id when it is short and plain, then a code of the id.
 */
function resourceTags(resource: ConnectionResource): { hint: string | null; ids: string[] } {
  const code = sha256Hex(resource.id).slice(0, 8);
  // Provider text inside a tag never holds a bracket (whatever is one in the compared
  // form): it could not close the tag early.
  const hint = resource.hint === undefined ? "" : withoutBrackets(resource.hint);
  return {
    hint: hint || null,
    ids: [/^[\w.-]{1,16}$/.test(resource.id) ? resource.id : code, code],
  };
}

/**
 * Whether the end of a name reads as a tag. Decided by `tagAtEnd`, on the one form names
 * are compared in (`nameKey`), so what counts as the same name and what counts as a tag
 * cannot disagree: full-width brackets, an invisible mark after the bracket and whatever
 * comes next are the same case (reviews of PR #54 and #58).
 */
const tagShaped = (name: string) => tagAtEnd(name) !== null;

/**
 * The library each listed resource becomes, under names that are distinct, stable and say
 * which is which (issue #52, reviewer L5 on PR #45): every row the picker offers can be
 * added, alone or together.
 *
 * - The name is the provider's (`owner/thing`) in full. Only one over `MAX_LIBRARY_NAME`
 *   characters (the cap on every library name: agents read it in front of every search
 *   line) is shortened, in the middle of the part after the owner, so the end that tells
 *   two long names apart stays; `full` keeps the unshortened text for the screen.
 * - Resources of the listing that would still share a name (the same name in full, or the
 *   same after shortening) all get a tag, "name [tag]": what the provider says tells them
 *   apart (`hint`) when that differs within the group, else the id when it is short, else
 *   a code of the id. All of them, so a name does not depend on which was added first.
 * - A name some other library of the organization already has (another account that goes
 *   by the same name, a rename) is avoided the same way; if the tagged name is taken too, a
 *   code of the connection and the resource is used.
 * - A tag is only ever the resource's own (reviewer L6 on PR #54): a provider name that
 *   itself ends in square brackets ("Meeting notes [sp-1]") always gets its resource's tag
 *   after it, and a hint that reads as another listed resource's id or code is not used,
 *   so whoever names things at the provider cannot make a library carry another
 *   resource's id.
 *
 * - Names do not depend on the order the provider lists things in: resources are named in
 *   the order of their ids.
 *
 * `taken`: `nameKey` of the organization's libraries. Names are compared by that key: two
 * that differ only in case, or in characters nobody sees, tell nobody which is which.
 */
function libraryNames(
  provider: ConnectionProvider,
  identity: ConnectionIdentity,
  connectionId: string,
  resources: ConnectionResource[],
  taken: ReadonlySet<string>,
): Map<string, ConnectionLibrary & { full: string }> {
  const owner = identity.displayName;
  const libraries = resources.map((resource) => provider.library(resource, identity));
  const whole = libraries.map((library) => providerLabel(library.name, Infinity));
  // The owner's part is kept as it is while the rest has room: what gives way is the
  // rest (one shortening mark per part, never a part lost between two marks).
  const fit = (name: string, max: number) =>
    name.length <= max
      ? name
      : name.startsWith(owner) && owner.length + 30 <= max
        ? owner + providerLabel(name.slice(owner.length), max - owner.length)
        : providerLabel(name, max);
  const plain = whole.map((name) => fit(name, MAX_LIBRARY_NAME));
  const groups = new Map<string, number[]>();
  plain.forEach((name, i) => groups.set(nameKey(name), [...(groups.get(nameKey(name)) ?? []), i]));
  const tagged = (name: string, tag: string) =>
    `${fit(name, MAX_LIBRARY_NAME - tag.length - 3)} [${tag}]`;

  // An id is a tag only when no other listed id reads the same ("SP-1" and "sp-1"): then
  // both take their code, whichever is listed or named first.
  const idKeys = new Map<string, number>();
  for (const r of resources) idKeys.set(nameKey(r.id), (idKeys.get(nameKey(r.id)) ?? 0) + 1);
  const all = resources.map((resource) => {
    const tags = resourceTags(resource);
    return idKeys.get(nameKey(resource.id))! > 1 ? { ...tags, ids: tags.ids.slice(-1) } : tags;
  });
  const used = new Set<string>();
  const out = new Map<string, ConnectionLibrary & { full: string }>();
  const byId = resources
    .map((_, i) => i)
    .sort((a, b) => (resources[a]!.id < resources[b]!.id ? -1 : 1));
  for (const i of byId) {
    const resource = resources[i]!;
    const free = (name: string) => !taken.has(nameKey(name)) && !used.has(nameKey(name));
    const group = groups.get(nameKey(plain[i]!))!;
    const own = all[i]!;
    // The hint only helps when no other member of the group gives the same one, and is
    // only trusted when it is not what another resource's tag would say.
    const hintKey = own.hint === null ? null : nameKey(own.hint);
    const hintWorks =
      hintKey !== null &&
      !group.some((j) => j !== i && all[j]!.hint !== null && nameKey(all[j]!.hint!) === hintKey) &&
      !all.some((other, j) => j !== i && other.ids.some((id) => nameKey(id) === hintKey));
    const candidates = [
      ...(hintWorks ? [own.hint!] : []),
      ...own.ids,
      ...[0, 1, 2, 3].map((n) => sha256Hex(`${connectionId}:${resource.id}:${n}`).slice(0, 8)),
    ];
    // A name that needs no tag: alone under its key, free, and not itself tag-shaped.
    const needsTag = group.length > 1 || !free(plain[i]!) || tagShaped(plain[i]!);
    const tag = needsTag
      ? (candidates.find((candidate) => free(tagged(whole[i]!, candidate))) ?? candidates.at(-1)!)
      : null;
    const name = tag === null ? plain[i]! : tagged(whole[i]!, tag);
    used.add(nameKey(name));
    out.set(resource.id, {
      ...libraries[i]!,
      name,
      full: tag === null ? whole[i]! : `${whole[i]!} [${tag}]`,
    });
  }
  return out;
}

export interface ConnectionChoices {
  provider: { id: string; label: string; noun: { one: string; many: string } };
  connection: { id: string; displayName: string };
  /**
   * `library`: the name its library gets (or has). `full`: the same name unshortened,
   * for the screen and for assistive technology; equal to `library` unless the name is
   * over the 140-character cap.
   */
  resources: Array<{ id: string; name: string; library: string; full: string; added: boolean }>;
}

/**
 * What the authorization showed, for the picker; null when the flow is not this person's
 * (user, organization, session), not finished, expired, or its connection is not active.
 */
export async function connectionChoices(
  ctx: DashboardContext,
  flowId: string,
  now = new Date(),
): Promise<ConnectionChoices | null> {
  const choices = await choicesOf(ctx, flowId, now);
  if (!choices) return null;
  return {
    provider: {
      id: choices.provider.id,
      label: choices.provider.label,
      noun: choices.provider.resourceNoun ?? { one: "item", many: "items" },
    },
    connection: choices.connection,
    resources: choices.resources.map(({ id, name, library, added }) => ({
      id,
      name,
      library: library.name,
      full: library.full,
      added,
    })),
  };
}

/** As `connectionChoices`, with the provider and the whole library of each resource. */
async function choicesOf(ctx: DashboardContext, flowId: string, now: Date) {
  await requireManage(ctx, "library.manage");
  if (!/^[0-9a-f-]{36}$/.test(flowId)) return null;
  const sessionId = await sessionIdOf(ctx);
  const orgId = ctx.actor.organizationId;
  const [flow] = await ctx.db
    .select({ provider: F.provider, connectionId: F.connectionId, result: F.result })
    .from(F)
    .innerJoin(C, and(eq(C.id, F.connectionId), eq(C.organizationId, F.organizationId)))
    .where(
      and(
        eq(F.id, flowId),
        eq(F.userId, ctx.actor.userId),
        eq(F.organizationId, orgId),
        eq(F.sessionId, sessionId),
        gt(F.expiresAt, now),
        sql`${F.result} is not null`,
        eq(C.status, "active"),
      ),
    )
    .limit(1);
  const provider = flow ? providersOf(ctx).get(flow.provider) : undefined;
  if (!flow?.result || !flow.connectionId || !provider) return null;
  const connectionId = flow.connectionId;
  const result = flow.result as unknown as FlowResult;
  // Every library of the organization: its name is taken, and one read through this
  // connection marks its resource as added (and shows the name it has now).
  const existing = await ctx.db
    .select({
      name: L.name,
      connectionId: L.connectionId,
      resourceId: sql<string | null>`${L.sourceConfig}->>'resourceId'`,
    })
    .from(L)
    .where(eq(L.organizationId, orgId));
  const added = new Map(
    existing
      .filter((row) => row.connectionId === connectionId && row.resourceId !== null)
      .map((row) => [row.resourceId!, row.name]),
  );
  const identity: ConnectionIdentity = { ...result.identity, metadata: {} };
  const names = libraryNames(
    provider,
    identity,
    connectionId,
    result.resources,
    new Set(existing.map((row) => nameKey(row.name))),
  );
  return {
    provider,
    connection: { id: connectionId, displayName: result.identity.displayName },
    resources: result.resources.map((resource) => {
      const library = names.get(resource.id)!;
      const has = added.get(resource.id);
      return {
        ...resource,
        library: has === undefined ? library : { ...library, name: has, full: has },
        added: has !== undefined,
      };
    }),
  };
}

export interface CreateConnectionLibrariesInput {
  flowId: string;
  /** The ticked resources, by the ids the picker posted. */
  resourceIds: string[];
  syncFrequency?: string;
}

/**
 * Add one library per ticked resource (D25). Each must be in what this person's own
 * authorization showed in this session. The library is read through the connection (no
 * token of its own), named by the provider's rule, granted to Everyone. All or nothing,
 * under the plan's limits like every other library (`insertLibraries`): connecting does
 * not bypass the free plan.
 */
export async function createConnectionLibraries(
  ctx: DashboardContext,
  input: CreateConnectionLibrariesInput,
  now = new Date(),
) {
  await requireManage(ctx, "library.manage");
  await requireVerifiedEmail(ctx);
  const choices = await choicesOf(ctx, input.flowId, now);
  if (!choices) throw new ConnectionError("start_again");
  const provider = choices.provider;
  const wanted = [...new Set(input.resourceIds)];
  if (wanted.length === 0) throw new ValidationError({ resources: "Tick at least one." });
  if (wanted.length > MAX_RESOURCES_PER_SUBMISSION) {
    throw new ValidationError({
      resources: `Add up to ${MAX_RESOURCES_PER_SUBMISSION} at a time. You selected ${wanted.length}.`,
    });
  }
  const picked = wanted.map((id) => {
    const resource = choices.resources.find((r) => r.id === id);
    if (!resource) {
      throw new ValidationError({
        resources: `Your ${provider.label} authorization did not show one of those. Nothing was added.`,
      });
    }
    return { resource, library: resource.library };
  });
  const settings = await librarySettings(ctx, {
    syncFrequency: input.syncFrequency,
    // D25: no "Who can read it" at creation; grants are edited on the library's page.
    everyone: true,
  });
  const orgId = ctx.actor.organizationId;
  const connectionId = choices.connection.id;
  return insertLibraries(ctx, {
    ...settings,
    libraries: picked.map(({ resource, library }) => ({
      name: library.name,
      sourceType: library.sourceType,
      sourceConfig: { ...library.sourceConfig, resourceId: resource.id },
      credential: null,
      connection: { id: connectionId, provider: provider.id },
    })),
    prepare: async (tx) => {
      // Under the plan lock: the connection is still this organization's and usable, and
      // none of the resources was added meanwhile.
      const [connection] = await tx
        .select({ id: C.id })
        .from(C)
        .where(and(eq(C.id, connectionId), eq(C.organizationId, orgId), ne(C.status, "removed")))
        .limit(1);
      if (!connection) throw new ConnectionError("start_again");
      const existing = await tx
        .select({ name: L.name })
        .from(L)
        .where(
          and(
            eq(L.organizationId, orgId),
            eq(L.connectionId, connectionId),
            inArray(sql`${L.sourceConfig}->>'resourceId'`, wanted),
          ),
        );
      if (existing.length > 0) {
        throw new ValidationError({
          resources: `Already added: ${existing.map((e) => e.name).join(", ")}. Reload the page and try again. Nothing was added.`,
        });
      }
    },
  });
}
