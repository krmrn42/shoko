import { and, eq, gt, max, min } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import { hashStoredToken } from "./revocation";

/**
 * How long a connection of an unverified client lasts (issue #296, D10).
 *
 * Anyone can register a client through open registration (DCR, `POST /oauth2/register`;
 * Cursor does), and nobody has checked who runs it. If a person is talked into one Allow
 * for an impersonating client, the client reads their organization's libraries for as long
 * as its refresh tokens keep working, and before this rule that was forever: Better Auth
 * gives each rotated refresh token a new `refreshTokenExpiresIn` from its issue, and the
 * client's program refreshes every hour. A shorter refresh period alone would only end a
 * connection left idle.
 *
 * So a connection of any client without a Client ID Metadata Document ends
 * `DCR_CONNECTION_LIMIT_S` after the authorization that started it (the code's exchange, at
 * most the code's 10 minutes after Allow), whether or not it refreshed in between. Its
 * refresh token is then refused with 400 `invalid_grant`, which MCP clients read as "sign
 * in again", and the person authorizes again, on the consent page once their last Allow
 * is 7 days old (`allowedWithinLimit`, below). Once the worker has deleted the connection's
 * expired tokens (issue #352), Better Auth refuses the unknown token itself, also with 400
 * `invalid_grant`. A client with a metadata document
 * (an `https` client id, published by its owner's site, named on the consent page) keeps
 * Better Auth's rule: each refresh token lasts `REFRESH_TOKEN_EXPIRES_IN_S` from its issue.
 *
 * How the end is kept without a column of its own: every refresh token issued to a limited
 * connection expires at the connection's end, not later (`capIssuedRefreshToken`, after
 * Better Auth stored it). The end of a connection is then the earliest of, over the refresh
 * tokens of its authorization (same client, person and authorization code, which Better
 * Auth carries from token to token): the first one's issue plus the limit, and any one's
 * expiry. The expiry carries the end forward when the first tokens are gone: a client that
 * revokes each replaced token deletes it (revocation.ts). This holds because an uncapped
 * expiry is never earlier than the end (`REFRESH_TOKEN_EXPIRES_IN_S` is longer than the
 * limit), so only a capped one can lower it. A token stored before this rule (30 days from
 * its issue) is not rewritten: its connection ends at its authorization plus the limit, as
 * far back as its stored tokens show.
 */
export const DCR_CONNECTION_LIMIT_S = 7 * 24 * 60 * 60;

/**
 * Better Auth's `refreshTokenExpiresIn`: how long each refresh token lasts from its issue.
 * Must stay longer than the limit (see above; connection-limit.test.ts checks it).
 */
export const REFRESH_TOKEN_EXPIRES_IN_S = 30 * 24 * 60 * 60;

/**
 * Whether connections of this client end after `DCR_CONNECTION_LIMIT_S`: every client but
 * one identified by a Client ID Metadata Document, whose client id is its `https` address
 * (the rule the consent page and the unused-client sweep use). Open registration generates
 * random letters for a client id, so a registrant cannot pick an `https` one.
 */
export function limitedConnection(clientId: string): boolean {
  return !clientId.startsWith("https://");
}

type RefreshTokenRow = Pick<
  typeof schema.oauthRefreshTokens.$inferSelect,
  "id" | "clientId" | "userId" | "authorizationCodeId" | "createdAt" | "expiresAt"
>;

async function findRefreshToken(db: Database, token: unknown): Promise<RefreshTokenRow | null> {
  if (typeof token !== "string" || token === "") return null;
  const RT = schema.oauthRefreshTokens;
  const [row] = await db
    .select({
      id: RT.id,
      clientId: RT.clientId,
      userId: RT.userId,
      authorizationCodeId: RT.authorizationCodeId,
      createdAt: RT.createdAt,
      expiresAt: RT.expiresAt,
    })
    .from(RT)
    .where(eq(RT.token, hashStoredToken(token)))
    .limit(1);
  return row ?? null;
}

/** When the connection `row` belongs to ends (see above). */
async function connectionEnd(db: Database, row: RefreshTokenRow): Promise<Date> {
  let firstIssued = row.createdAt.getTime();
  let earliestExpiry = row.expiresAt.getTime();
  if (row.authorizationCodeId !== null) {
    const RT = schema.oauthRefreshTokens;
    const [family] = await db
      .select({ firstIssued: min(RT.createdAt), earliestExpiry: min(RT.expiresAt) })
      .from(RT)
      .where(
        and(
          eq(RT.clientId, row.clientId),
          eq(RT.userId, row.userId),
          eq(RT.authorizationCodeId, row.authorizationCodeId),
        ),
      );
    if (family?.firstIssued) firstIssued = Math.min(firstIssued, family.firstIssued.getTime());
    if (family?.earliestExpiry) {
      earliestExpiry = Math.min(earliestExpiry, family.earliestExpiry.getTime());
    }
  }
  return new Date(Math.min(firstIssued + DCR_CONNECTION_LIMIT_S * 1000, earliestExpiry));
}

/**
 * Before Better Auth's refresh grant: whether the refresh token presented belongs to a
 * limited connection that has ended, by `now`. Judged by the token's own stored client,
 * whatever client the request names, so no spelling of the request can read it differently
 * from Better Auth (review of PR #342). False for anything this rule does not decide (no
 * such token, a client with a metadata document), which Better Auth then answers as before.
 */
export async function refreshPastConnectionEnd(
  db: Database,
  body: Record<string, unknown> | undefined,
  now: Date = new Date(),
): Promise<boolean> {
  const row = await findRefreshToken(db, body?.refresh_token);
  if (!row || !limitedConnection(row.clientId)) return false;
  return now.getTime() >= (await connectionEnd(db, row)).getTime();
}

/**
 * After Better Auth issued `issued` at the token endpoint (a code exchange, or a refresh of
 * `presented`): a limited connection's new refresh token expires at the connection's end
 * when that comes first.
 */
export async function capIssuedRefreshToken(
  db: Database,
  issued: unknown,
  presented: unknown,
): Promise<void> {
  const row = await findRefreshToken(db, issued);
  if (!row || !limitedConnection(row.clientId)) return;
  let end = await connectionEnd(db, row);
  // The token it replaced: its connection, also when the authorization code is unknown.
  const previous = await findRefreshToken(db, presented);
  if (previous && previous.clientId === row.clientId && previous.userId === row.userId) {
    const previousEnd = await connectionEnd(db, previous);
    if (previousEnd < end) end = previousEnd;
  }
  const RT = schema.oauthRefreshTokens;
  await db
    .update(RT)
    .set({ expiresAt: end })
    .where(and(eq(RT.id, row.id), gt(RT.expiresAt, end)));
}

/**
 * Whether the person pressed Allow for this client in this organization within the last
 * `DCR_CONNECTION_LIMIT_S`, as far as the consent page may be skipped for a limited client
 * (`clientApproved`, client-approval.ts). True for a client with a metadata document.
 *
 * Without it, the limit ended nothing (review of PR #342, Medium): once a connection was
 * refused, the client's link loaded once in the person's signed-in browser (`prompt=none`,
 * from any page they visit) got a new code with no page and a new 7 days, again and again.
 * Now a code without the page comes only within 7 days of an Allow, so one Allow gives at
 * most two connections: the one it started and one started without the page just before
 * its 7 days ran out, which ends 7 days later. After that the person sees the consent page.
 * The consent's `updated_at` is the last Allow: Better Auth sets it when the consent is
 * given and again at each Allow (and at `/oauth2/update-consent`, which only the person's
 * session can call); nothing else writes it.
 */
export async function allowedWithinLimit(
  db: Database,
  key: { clientId: string; userId: string; organizationId: string },
  now: Date = new Date(),
): Promise<boolean> {
  if (!limitedConnection(key.clientId)) return true;
  const C = schema.oauthConsents;
  const [consent] = await db
    .select({ lastAllowed: max(C.updatedAt) })
    .from(C)
    .where(
      and(
        eq(C.clientId, key.clientId),
        eq(C.userId, key.userId),
        eq(C.referenceId, key.organizationId),
      ),
    );
  const lastAllowed = consent?.lastAllowed;
  return !!lastAllowed && now.getTime() < lastAllowed.getTime() + DCR_CONNECTION_LIMIT_S * 1000;
}
