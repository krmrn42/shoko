import { BASE_ERROR_CODES, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  APIError,
  addOAuthServerContext,
  createAuthEndpoint,
  createAuthMiddleware,
  formCsrfMiddleware,
  getSessionFromCtx,
  sendVerificationEmailFn,
  sensitiveSessionMiddleware,
} from "better-auth/api";
import type { BetterAuthPlugin } from "better-auth";
import { randomUUID } from "node:crypto";
import { jwtVerify } from "jose";
import { JWTExpired } from "jose/errors";
import { jwt, organization } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { deleteSessionCookie, setSessionCookie } from "better-auth/cookies";
import { mcp } from "@better-auth/mcp";
import { getOAuthProviderState } from "@better-auth/oauth-provider";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { CIMD_ORIGIN_BOUND_FIELDS } from "./cimd";
import { authorizeAnswer, errorCodeOf, leavesSite } from "./authorize-answer";
import { clientApproved } from "./client-approval";
import { authorizationClientId } from "./consent-choice";
import { authorizationRedirectUri, recordAllowedReturnAddress } from "./consent-return-address";
import {
  refusedRegistrationDescription,
  refusedRegistrationRedirect,
} from "./registration-redirects";
import { ensureEveryoneGroup, getMemberRoles, joinEveryoneGroup, rolesCan } from "@shoko/access";
import { getConfig, type Config } from "@shoko/config";
import { createLogger, type Logger } from "@shoko/config/logger";
import { authSchema, getDb, schema, type Database } from "@shoko/db";
import { consumeCounter, peekCounter } from "@shoko/db/counters";
import { and, eq, isNull, sql } from "drizzle-orm";
import * as z from "zod";
import {
  alignPersonalOrganization,
  hasPassword,
  signInProviders,
  choosePasswordAndVerify,
  deleteUnverifiedAccount,
  findAccountByEmail,
  forgetResetTokens,
  reclaimNeverVerifiedAccount,
  revokeEverythingFor,
  verifyAfterReset,
  verifyWithProof,
} from "./accounts";
import { requireAddressKey } from "./address";
import {
  ALLOW_AGAIN_PER_HOUR,
  allowGoogleIdentity,
  confirmGoogleSession,
  currentPasswordHash,
  recordGoogleSignIn,
  refuseRemovedGoogleLink,
  removeGoogleIdentity,
  signOutOtherSessions,
  type IdentityChangeRefusal,
} from "./identities";
import { sitePath } from "./site-path";
import { hasUnstorableText, isAcceptableImage, isAcceptableName } from "./text";
import {
  SIGN_UP_PROOF_MAX_AGE_S,
  newSignUpSecret,
  readCookie,
  signUpProofCookieName,
  storeCreatorProof,
} from "./sign-up-proof";
import {
  EMAIL_API_METHODS,
  EMAIL_PATHS,
  createDelivery,
  createInvitationDelivery,
  currentRequestState,
  emailNotSent,
  inEmailOutage,
  withEmailState,
  withNewEmailState,
} from "./email-delivery";
import { CLIENT_IP_HEADER } from "./client-ip";
import { invitationEmail } from "./invitation-email";
import {
  MAX_ORGANIZATIONS_PER_USER,
  claimOrganizationSlot,
  invitationEmailRefusal,
  organizationsCreatedBy,
  REJECTED_ADDRESSES_PER_NETWORK_PER_HOUR,
  TOO_MANY_SIGNUPS_FROM_NETWORK,
  isEmailBudgetKey,
  recordRejectedAddress,
  refundAll,
  rejectedAddressesFrom,
  signUpRefusal,
  underResendLimit,
  underResetLimit,
  underSignUpEmailLimit,
} from "./limits";
import { canSendEmail, sendEmail, type EmailMessage } from "./email";
import {
  NO_MEMBER_LIMIT,
  keepWithinMemberLimit,
  memberLimitReached,
  refuseAtMemberLimit,
  reopenInvitation,
  type MemberLimit,
} from "./member-limit";
import { createDisconnectToken } from "./reset-disconnect";
import {
  CONSENT_ORGANIZATION_CHANGED,
  CONSENT_ORGANIZATION_HEADER,
  JWT_KEY_GRACE_S,
  JWT_KEY_ROTATION_S,
  LIBRARIES_READ_SCOPE,
  OAUTH_SCOPES,
} from "./constants";
import {
  GOOGLE_PROVIDER_ID,
  SIGN_IN_SOCIAL_FIELDS,
  admitIdentity,
  GOOGLE_SIGN_IN_ERRORS,
  googleIdentityAddedEmail,
  googleIdentityAllowedEmail,
  googleIdentityManyChangesEmail,
  googleIdentityRemovedEmail,
  googleProviderConfig,
  isAcceptableReturnQuery,
  googleReturnQuery,
  googleSignupSource,
  withReturnQuery,
  pointGoogleAtFake,
  refusalRedirect,
  releaseAddressInFlight,
  type GoogleIdentityNotice,
  type IdentityToAdmit,
} from "./google";
import { HashGate } from "./hash-gate";
import { firstOrganizationIdForUser, personalOrganizationFor } from "./personal-org";
import { revokeToken } from "./revocation";
import { parseSignupSource } from "./signup-source";
import { createTokenVerifier } from "./verify";

/** A password-reset link works this long, and once (Better Auth consumes the token). */
export const RESET_PASSWORD_TOKEN_TTL_S = 60 * 60;

/**
 * F1/F2, R5: a verification link opened by a browser that did not make the sign-up lands on
 * this web page with the link's token; the page asks for a password and posts both to
 * CHOOSE_PASSWORD_ENDPOINT. Opening the link creates nothing.
 */
export const CHOOSE_PASSWORD_PATH = "/choose-password";
export const CHOOSE_PASSWORD_ENDPOINT = "/verify-email/choose-password";

/**
 * Issue #87: remove a Google identity from the signed-in account, allow a removed one
 * again, and end every other session. All need proof beyond the session cookie
 * (identities.ts).
 */
export const REMOVE_GOOGLE_IDENTITY_ENDPOINT = "/sign-in-methods/remove-google";
export const ALLOW_GOOGLE_IDENTITY_ENDPOINT = "/sign-in-methods/allow-google";
export const SIGN_OUT_OTHERS_ENDPOINT = "/sign-in-methods/sign-out-others";

/**
 * WRONG passwords one session may offer to those endpoints per quarter of an hour (review
 * of PR #97, M1). Counted per SESSION and only for a wrong password: a request without
 * proof, a correct password, a Google proof and every other session of the account spend
 * nothing and are refused by nothing here, so nobody can lock the owner out of removing an
 * identity. Through THESE endpoints a borrowed cookie learns of at most this many passwords
 * per window that they are wrong, and can at most exhaust the one session it shares with
 * its owner, who signs in again (the message says so) and gets a session with its own
 * count. An account-wide count would be the lockout again.
 *
 * This is not the bound on guessing an account's password as a whole. Two other endpoints
 * answer whether a password is right, and they have only Better Auth's limiter (production
 * only, per client address and path, 3 requests per 10 seconds for paths that start with
 * `/sign-in` or `/change-password`; these endpoints' paths start with `/sign-in` too):
 * `/sign-in/email`, for anyone who knows the address, and `/change-password`, for a session
 * holder. `/verify-password` was a third and is switched off (DISABLED_PATHS).
 */
export const WRONG_PASSWORDS_PER_SESSION = 5;
export const WRONG_PASSWORDS_WINDOW_MS = 15 * 60_000;

/**
 * Second review of PR #97, N1: the emails about an account's Google identities, bounded.
 * Nothing limited them, and remove, allow again, sign in again could be looped: each turn
 * three emails, on the provider's rate and quota that verification and reset emails need.
 *
 * - "Allow again" is the one step such a loop cannot do without, and it is no security
 *   action, so IT is bounded and refused past the bound, with a message. A removal and
 *   "Sign out everywhere else" are never refused and never counted.
 * - Independently, the emails that are repeats fold (`notifyGoogleIdentity` says which are
 *   repeats and which are always sent): at most REPEAT_NOTICES_PER_HOUR an hour per
 *   address, the last one carrying the change that triggered it and saying what is no
 *   longer emailed one by one this hour. A removal and the first addition of an identity
 *   in an hour never fold, so neither can be hidden behind noise.
 * - A notice that fails to send does not count towards the email outage (email-delivery.ts).
 */
export { ALLOW_AGAIN_PER_HOUR };
// 20, not the 11 one account can reach in an hour within ALLOW_AGAIN_PER_HOUR: an
// account's own changes never meet the fold; it takes repeats from several accounts or
// identities aimed at one address.
export const REPEAT_NOTICES_PER_HOUR = 20;
/** What became of a notice: sent; a repeat past the hour's bound; or the send failed. */
export type IdentityNoticeOutcome = "sent" | "not-sent-many" | "failed";

/**
 * Third review of PR #97, M1: password hashes of the sign-in-method endpoints that run at
 * once in one process. Better Auth verifies with `node:crypto` scrypt, on libuv's thread
 * pool (4 threads by default, shared with file and DNS work), so a burst of checks must
 * not take all of it. Requests over this wait in memory, holding no database connection.
 */
export const PASSWORD_HASHES_AT_ONCE = 2;
/** How long a check counts as under way if it never reports back (its process died). */
export const CHECK_UNDER_WAY_MS = 60_000;
const HOUR_MS = 60 * 60_000;

export type VerificationLink =
  { state: "valid"; userId: string; email: string } | { state: "expired" | "invalid" };

/** Read a verification link's token (Better Auth's HS256 JWT) without acting on it. */
export async function readVerificationLink(
  secret: string,
  token: string | undefined | null,
): Promise<VerificationLink> {
  if (!token || token.length > 4096) return { state: "invalid" };
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
    });
    const { email, userId, updateTo, requestType } = payload as Record<string, unknown>;
    if (typeof email !== "string" || typeof userId !== "string" || updateTo || requestType) {
      return { state: "invalid" };
    }
    return { state: "valid", userId, email: email.toLowerCase() };
  } catch (error) {
    return { state: error instanceof JWTExpired ? "expired" : "invalid" };
  }
}

/**
 * Sign-up answers take at least this long in production, so a new, a never-verified and a
 * verified address cannot be told apart by how long the answer took (F1). Each of them sends
 * one email while the address's budget lasts and none after; what differs is database work
 * (tens of milliseconds), which the floor hides.
 */
export const SIGN_UP_MINIMUM_MS = 1_000;

const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 128;

/**
 * Better Auth's sign-up body schema, copied exactly (better-auth 1.7.27,
 * api/routes/sign-up.mjs; same zod). Review 6, F1: Shoko validates a sign-up the way Better
 * Auth will and REFUSES what fails, before counting anything, so nothing Better Auth would
 * serve can skip Shoko's limits.
 */
const signUpBody = z
  .object({
    name: z.string(),
    email: z.email(),
    password: z.string().nonempty(),
    image: z.string().optional(),
    callbackURL: z.string().optional(),
    rememberMe: z.boolean().optional(),
  })
  .and(z.record(z.string(), z.any()));

const invalidBody = () =>
  new APIError("BAD_REQUEST", { code: "VALIDATION_ERROR", message: "Invalid request body." });

/** Drop a person's group memberships in an organization they no longer belong to. */
async function removeFromAllGroups(
  db: Database,
  member: { userId: string; organizationId: string },
) {
  await db
    .delete(schema.groupMembers)
    .where(
      and(
        eq(schema.groupMembers.organizationId, member.organizationId),
        eq(schema.groupMembers.principalType, "user"),
        eq(schema.groupMembers.principalId, member.userId),
      ),
    );
}

/**
 * Better Auth logs a request it refuses for its Origin or a callback/redirect URL at error
 * level ("Invalid origin: https://evil.example", origin-check middleware). Anyone can send such
 * a request, so it is a refusal, not a fault: it goes out as a warning, keeping the error level
 * for things that are broken (production check, 2026-11-22). The same goes for a provider
 * callback with a state this browser did not start, and for a Google sign-in Better Auth
 * refuses to link (issue #62). A code the provider rejects stays an error: it is also what a
 * wrong client secret looks like.
 */
const REFUSED_REQUEST_MESSAGE =
  /^(Invalid (origin|callbackURL|redirectURL|errorCallbackURL|newUserCallbackURL): |Blocked cross-site navigation login attempt|State not found|account_not_linked$)/;

/**
 * "Failed to parse state" is two things in Better Auth: a state this browser did not start,
 * is too old or was tampered with (a `StateError` with a `state_…` code: a refusal), and a
 * failure to read the state from the database (any other error: a fault, which stays an
 * error). Second review of issue #62, N7.
 */
const STATE_PARSE_MESSAGE = "Failed to parse state";
const isStateRefusal = (error: unknown) =>
  typeof (error as { code?: unknown } | undefined)?.code === "string" &&
  (error as { code: string }).code.startsWith("state_");

export function betterAuthLogLevel<L extends "debug" | "info" | "warn" | "error">(
  level: L,
  message: string,
  error?: unknown,
): L | "warn" {
  if (level !== "error") return level;
  if (message === STATE_PARSE_MESSAGE) return isStateRefusal(error) ? "warn" : level;
  return REFUSED_REQUEST_MESSAGE.test(message) ? "warn" : level;
}

/**
 * Better Auth endpoints that Shoko switches off (they answer 404). `/token` would hand out
 * session JWTs. The rest came with the Google provider (issue #62) and Shoko uses none of
 * them: linking and unlinking by request (accounts are linked only by the gate in
 * google.ts, and unlinking the password account would let a session replace a password it
 * does not know), reading or refreshing a provider's tokens (Shoko keeps none), and the
 * provider's profile and the account list (Settings reads its own table). Issue #87 looked
 * at opening `/link-social` and `/unlink-account` for several Google identities and kept
 * both off (google.ts says why); a Google identity is removed through Shoko's own endpoint
 * (REMOVE_GOOGLE_IDENTITY_ENDPOINT), which asks for proof beyond the session.
 * `apps/web/test/auth-endpoints.test.ts` lists every endpoint that is reachable, so a new
 * one in a Better Auth upgrade fails there until it is decided.
 */
/**
 * The request fields in which a caller names where Better Auth should send the browser
 * (its origin-check middleware reads the same ones). Each must be a `sitePath`.
 */
export const REDIRECT_TARGET_FIELDS = [
  "callbackURL",
  "errorCallbackURL",
  "newUserCallbackURL",
  "redirectTo",
] as const;

/** The answer to an Allow that does not mean the organization the session holds. */
function consentOrganizationChanged(): APIError {
  return new APIError("CONFLICT", {
    code: CONSENT_ORGANIZATION_CHANGED,
    message: "The organization changed. Check the one shown, then allow again.",
  });
}

/** Shoko's page for Better Auth's error redirects (apps/web/app/(auth)/auth-error). */
export const AUTH_ERROR_PATH = "/auth-error";

export const DISABLED_PATHS = [
  // Second review of PR #97 (N2, N3). Three ways to end sessions with a session alone: an
  // earlier holder's day-old cookie ended the present holder's fresh session and stayed
  // in. Nothing of Shoko's calls them (sign-out is `/sign-out`; "Sign out my other
  // browsers" is an option of `/change-password`; "Sign out everywhere else" is Shoko's
  // endpoint with proof). And `/verify-password`, a password oracle for whoever holds a
  // session, which nothing of Shoko's calls either.
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/verify-password",
  "/token",
  "/link-social",
  "/unlink-account",
  "/get-access-token",
  "/refresh-token",
  "/account-info",
  "/list-accounts",
  // Issue #146 (auth sweep #108, M1 path B): managing OAuth clients with a session. Whoever
  // registered a client while signed in could re-point it with `/oauth2/update-client` after
  // someone else allowed it, and that person's next code went to the new address. Nothing of
  // Shoko's calls them: MCP clients register through `/oauth2/register` (with no owner, see
  // hooks.before) or a Client ID Metadata Document, and a connection is ended by deleting
  // its consent.
  "/oauth2/create-client",
  "/oauth2/update-client",
  "/oauth2/delete-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/client/rotate-secret",
  "/oauth2/client/rotate-keys",
  // Issue #145 (review of PR #267): resuming an authorization by request. With
  // `postLogin: true` and a consent page's signed query (Better Auth marks the page it sends
  // when no consent exists in the active organization), it issues a code without asking
  // `postLogin.shouldRedirect`, so neither the return-address rule nor #99's applies. Nothing
  // of Shoko's calls it: the consent page answers through `/oauth2/consent`, and sign-in
  // continues an authorization by itself.
  "/oauth2/continue",
] as const;

/** The token columns of an account row; Shoko never fills them (issue #62). */
const NO_PROVIDER_TOKENS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
  scope: null,
} as const;

export interface CreateAuthOptions {
  config?: Config;
  db?: Database;
  /** Add Better Auth's Next.js cookie plugin (server actions). Off for non-Next hosts and tests. */
  nextjs?: boolean;
  /** Where Better Auth's own log lines go (default: a JSON logger for "auth"). */
  logger?: Logger;
  /**
   * Deliver an email (default: Resend, or the console outside production). Tests pass a
   * sink to read verification and invitation links; there is no other way around email
   * verification, in any environment.
   */
  sendEmail?: (message: EmailMessage) => Promise<void>;
  /** Waits between email retries (tests pass a fake clock). */
  sleep?: (ms: number) => Promise<void>;
  /** The time, for the wrong-password bound of the sign-in-method endpoints (tests move it). */
  now?: () => Date;
  /**
   * Better Auth's own per-address rate limits (sign-in, reset, resend, client registration).
   * Default: on in production only. Tests turn them on to check how addresses are counted.
   */
  rateLimit?: boolean;
  /** Minimum duration of a sign-up answer (default SIGN_UP_MINIMUM_MS in production, else 0). */
  signUpMinimumMs?: number;
  /**
   * Better Auth's Origin check. Default: Better Auth's (on, except under NODE_ENV=test).
   * Tests pass true to check it.
   */
  originCheck?: boolean;
  /**
   * #375 (D33): how many members an organization may have (member-limit.ts). Web passes
   * the plan's (`@shoko/billing`). Default: no limit, on any plan.
   */
  memberLimit?: MemberLimit;
}

/**
 * The Better Auth instance (D10). Lives in apps/web: sign-in, organizations, and the
 * OAuth 2.1 authorization server for MCP clients. apps/mcp does NOT construct this; it
 * verifies tokens with `@shoko/auth/verify` straight from the database.
 */
export function createAuth(options: CreateAuthOptions = {}) {
  const {
    config = getConfig(),
    db = getDb(),
    nextjs = true,
    logger,
    memberLimit = NO_MEMBER_LIMIT,
  } = options;
  const webUrl = config.web.publicUrl;
  // Revocation inspects JWT access tokens with the same keys the MCP verifier uses.
  const tokens = createTokenVerifier({
    db,
    issuer: config.auth.issuer,
    resource: config.mcp.resource,
    apiKeyPepper: config.auth.apiKeyPepper,
  });
  const authLogger = logger ?? createLogger("auth", config.logLevel);
  const send = options.sendEmail ?? ((message: EmailMessage) => sendEmail(config, message));
  // Gap C: a failed send is logged without the address and answered with a retry message.
  // N5: account emails retry and alone can declare an outage; invitations never block them.
  const deliver = createDelivery({ db, logger: authLogger, send, sleep: options.sleep });
  const deliverInvitation = createInvitationDelivery({ db, logger: authLogger, send });

  /**
   * N1/N6, before Better Auth handles a sign-up. Only an attempt that passes Better Auth's
   * own validation is counted or acted on; anything else is left for Better Auth to refuse.
   * R2: there is no Origin test here. Better Auth's router refuses an untrusted Origin
   * before any hook runs (with cookies; without them it accepts any), so every request that
   * reaches this point is one Better Auth goes on to answer, and all of Shoko's limits apply
   * to it. (A raw string comparison used to let `Origin: https://host/` skip them all.)
   */
  async function beforeSignUp(
    ctx: Parameters<typeof formCsrfMiddleware>[0] & {
      body?: unknown;
      headers?: Headers;
    },
  ) {
    // Review 5, A: Better Auth's own CSRF/Origin decision for sign-up runs inside the
    // endpoint, after this hook. Run it first (Better Auth's order), so a sign-up it would
    // refuse (no cookie, a foreign Origin) spends no budget and no slot.
    await formCsrfMiddleware(ctx);
    // Review 6, F1: then its body validation and password policy; anything it would refuse
    // is refused here, and anything Shoko cannot key (over 254 characters, non-ASCII) too.
    const parsed = signUpBody.safeParse(ctx.body);
    if (!parsed.success) throw invalidBody();
    // F3: a name or picture Shoko would not store is refused here, before any counter,
    // hold or lookup, so the answer cannot depend on the address.
    if (!isAcceptableName(parsed.data.name) || !isAcceptableImage(parsed.data.image)) {
      throw invalidBody();
    }
    const email = requireAddressKey(parsed.data.email);
    if (parsed.data.password.length < MIN_PASSWORD_LENGTH) {
      throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.PASSWORD_TOO_SHORT);
    }
    if (parsed.data.password.length > MAX_PASSWORD_LENGTH) {
      throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.PASSWORD_TOO_LONG);
    }
    const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
    const existing = await findAccountByEmail(db, email);
    const reclaims = existing !== null && !existing.emailVerified;
    const state = currentRequestState();
    const ledger = ledgerFor("/sign-up/email");
    // Review 6, F2: a network whose sign-ups keep naming addresses the provider refuses
    // outright is stopped (each one is an account that can never be verified).
    if (ip && (await rejectedAddressesFrom(db, ip)) >= REJECTED_ADDRESSES_PER_NETWORK_PER_HOUR) {
      throw new APIError("TOO_MANY_REQUESTS", {
        code: "TOO_MANY_SIGNUPS",
        message: TOO_MANY_SIGNUPS_FROM_NETWORK,
      });
    }
    const refusal = await signUpRefusal(db, {
      ip,
      createsAccount: existing === null || reclaims,
      ledger,
      onBrake: ({ perHour }) =>
        authLogger.error("sign-up brake on: global sign-ups over the hourly limit", {
          alert: "signup-brake",
          perHour,
        }),
    });
    if (refusal) {
      throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_SIGNUPS", message: refusal });
    }
    // F1: every valid sign-up takes one from the address's sign-up email budget (and the
    // requester's share of it), whatever the address's state; over it, the sign-up goes ahead
    // and sends nothing. Its own budget, so the public resend endpoint cannot spend it.
    const emailAllowed = await underSignUpEmailLimit(db, email, ip, ledger);
    if (state) {
      state.signUpEmailAllowed = emailAllowed;
      state.signUpSecret = newSignUpSecret();
      state.signUpEmail = email;
      // R1: a never-verified account is re-claimed, always: same ids, new password, name and
      // sign-up source (checked the same way as a new account's; a sign-up without one clears
      // the earlier one, since nothing of the replaced sign-up is kept), this browser's proof.
      // Better Auth answers it as an existing address, so the create hook never sees this
      // sign-up's source: the re-claim writes it, once Better Auth has accepted the request
      // (hooks.after; review 5, A: nothing changes for a refused one).
      if (reclaims) {
        state.pendingReclaim = {
          userId: existing.id,
          name: parsed.data.name,
          password: parsed.data.password,
          signupSource: parseSignupSource(
            (ctx.body as { signupSource?: unknown } | undefined)?.signupSource,
          ),
        };
      }
    }
  }

  /** The "you already have an account" notice (within the sign-up email budget). */
  async function sendExistingAccountNotice(email: string) {
    if (currentRequestState()?.signUpEmailAllowed === false) return;
    await deliver("existing-account", {
      to: email,
      subject: "Someone tried to create a Shoko account with your email",
      text: `Someone tried to create a Shoko account with this email address, which already has one.\n\nIf it was you, sign in at ${webUrl}/sign-in. If you forgot your password, reset it from there.\nIf it was not you, you can ignore this email.`,
    });
  }

  /**
   * Review 5: where a verification link may send the person afterwards. A sign-up for a
   * never-verified address may be someone else's, and its callbackURL would land the owner
   * on a page of that person's choosing (an OAuth consent, say). Only the dashboard and
   * invitation pages are allowed; anything else becomes /app.
   */
  function safeVerificationCallback(url: string): string {
    const link = new URL(url);
    const next = link.searchParams.get("callbackURL") ?? "";
    const allowed =
      /^\/app(\/[A-Za-z0-9/_-]*)?$/.test(next) ||
      /^\/accept-invitation\/[A-Za-z0-9_-]+$/.test(next);
    if (!allowed) link.searchParams.set("callbackURL", "/app");
    return link.toString();
  }

  /** F2: see hooks.before. Throws the wrong-password answer for an unverified account. */
  async function refuseUnverifiedSignIn(ctx: {
    body?: unknown;
    context: { password: { verify: (p: { hash: string; password: string }) => Promise<boolean> } };
  }) {
    const { email, password } = (ctx.body ?? {}) as { email?: unknown; password?: unknown };
    // Anything Better Auth refuses before looking the address up (a password over the
    // maximum, say) is left to it, so that answer stays the same for every address.
    // R3: validate exactly as Better Auth does (the raw string, no trimming), so an input it
    // refuses is refused the same way for every address.
    if (typeof password !== "string" || password.length > MAX_PASSWORD_LENGTH) return;
    // Review 6, F1: fail closed; an address Shoko cannot key is refused for every state.
    const address = requireAddressKey(email);
    const [row] = await db
      .select({ verified: schema.users.emailVerified, hash: schema.accounts.password })
      .from(schema.users)
      .innerJoin(
        schema.accounts,
        and(
          eq(schema.accounts.userId, schema.users.id),
          eq(schema.accounts.providerId, "credential"),
        ),
      )
      .where(eq(schema.users.email, address))
      .limit(1);
    if (!row || row.verified) return;
    if (row.hash) await ctx.context.password.verify({ hash: row.hash, password });
    throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);
  }

  /**
   * The request's counter ledger (limits.ts), owned by the endpoint `path` whose
   * before-hook takes counters; only that endpoint's after-hook gives them back.
   */
  function ledgerFor(path: string) {
    const state = currentRequestState();
    if (!state) return undefined;
    state.ledgerPath ??= path;
    if (state.ledgerPath !== path) return undefined;
    return (state.ledger ??= []);
  }

  /** The browser's sign-up secret (sign-up-proof.ts), from a request's Cookie header. */
  const proofCookie = signUpProofCookieName(webUrl.startsWith("https://"));

  /**
   * R5: "choose your password" from a verification link opened outside the browser that
   * signed up. A POST with the link's token and the new password (JSON, so cross-site forms
   * cannot send it, and Better Auth's origin check applies): under the address lock it sets
   * the password, verifies the address, revokes sessions, grants and keys, forgets the proof
   * and outstanding reset links, then signs the person in.
   */
  // A notice about an account's Google identities, not a step of what caused it: sent
  // through the delivery that retries account emails; if it still fails, that is logged (by
  // `deliver`) and the sign-in or removal stands.
  /**
   * The emails about an account's Google identities, bounded without ever hiding what
   * matters (N1, then L1 of the third review). Whatever happens here, the change it tells
   * of stands.
   *
   * - `always`: a removal, and every addition (a link). Sent
   *   every time, naming the account; never folded, because these are the changes an
   *   attacker would want to hide behind noise.
   * - the rest (allowed again, moved) are repeats: at most
   *   REPEAT_NOTICES_PER_HOUR an hour per address, the last one saying, with the change
   *   that triggered it, that further repeats this hour are not emailed one by one.
   *
   * Nothing stands between an `always` notice and its sending (fifth review: a ceiling
   * checked first let a removal go untold). What is always sent is bounded where it
   * arises: an account holds at most MAX_GOOGLE_IDENTITIES and accepts at most
   * GOOGLE_IDENTITIES_ADDED_PER_HOUR links an hour (the gate, google.ts), so in an hour
   * its address gets at most that many additions and, with the ones it had, twice that
   * many removals.
   *
   * Returns what became of the notice, for the page that reports the change: it must
   * never say "we emailed you" when nothing was sent.
   */
  async function notifyGoogleIdentity(
    kind: GoogleIdentityNotice,
    message: EmailMessage,
    always = false,
  ): Promise<IdentityNoticeOutcome> {
    let last = false;
    if (!always) {
      const repeats = await consumeCounter(db, {
        key: `identity-repeat-notices:${message.to.toLowerCase()}`,
        windowMs: HOUR_MS,
        max: REPEAT_NOTICES_PER_HOUR,
      });
      if (!repeats.allowed) {
        authLogger.warn("identity notice not sent: a repeat over the hourly bound", { kind });
        return "not-sent-many";
      }
      last = repeats.count === REPEAT_NOTICES_PER_HOUR;
    }
    // A failed send is logged by `deliver`: a notice only.
    return deliver(
      last ? "google-identity-many" : kind,
      last ? googleIdentityManyChangesEmail(message, webUrl) : message,
    ).then(
      () => "sent" as const,
      () => "failed" as const,
    );
  }

  /** The password hashes of the endpoints below: few at once, fair between sessions. */
  const hashGate = new HashGate(PASSWORD_HASHES_AT_ONCE);
  const now = options.now ?? (() => new Date());

  const choosePassword = createAuthEndpoint(
    CHOOSE_PASSWORD_ENDPOINT,
    {
      method: "POST",
      body: z.object({ token: z.string(), newPassword: z.string() }),
    },
    async (ctx) => {
      const { token, newPassword } = ctx.body;
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.PASSWORD_TOO_SHORT);
      }
      if (newPassword.length > MAX_PASSWORD_LENGTH) {
        throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.PASSWORD_TOO_LONG);
      }
      const link = await readVerificationLink(ctx.context.secret, token);
      if (link.state !== "valid") {
        throw APIError.from(
          "BAD_REQUEST",
          link.state === "expired"
            ? BASE_ERROR_CODES.TOKEN_EXPIRED
            : BASE_ERROR_CODES.INVALID_TOKEN,
        );
      }
      const passwordHash = await ctx.context.password.hash(newPassword);
      const outcome = await choosePasswordAndVerify(db, {
        userId: link.userId,
        email: link.email,
        passwordHash,
      });
      if (outcome === "already-verified") {
        throw new APIError("BAD_REQUEST", {
          code: "ALREADY_VERIFIED",
          message: "This address is already verified. Sign in, or reset your password.",
        });
      }
      if (outcome !== "verified")
        throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.INVALID_TOKEN);
      const user = await ctx.context.internalAdapter.findUserById(link.userId);
      const session = user ? await ctx.context.internalAdapter.createSession(link.userId) : null;
      if (!user || !session) {
        throw APIError.from("INTERNAL_SERVER_ERROR", BASE_ERROR_CODES.FAILED_TO_CREATE_SESSION);
      }
      await setSessionCookie(ctx, { session, user });
      return ctx.json({ status: true, signedIn: true });
    },
  );

  /**
   * Issue #87: what a request to change the ways into its account must show before anything
   * is looked up for it. A session (read from the database, never a cached cookie), then
   * proof beyond the session: the account's password when one is sent, otherwise the
   * session itself must be a Google sign-in a few minutes old (checked under the lock,
   * identities.ts). JSON only, so a cross-site form cannot send it, and Better Auth's
   * origin check applies. Only a wrong password is counted, per session
   * (WRONG_PASSWORDS_PER_SESSION): the place is taken before the password is checked, so
   * guesses sent together cannot pass the bound, and given back when the password is right.
   */
  const signInMethodBody = {
    // An empty password is a mistake in the form, not a guess: refused as a bad request.
    password: z.string().min(1).max(MAX_PASSWORD_LENGTH).optional(),
  };
  async function offeredProof(ctx: {
    body: { password?: string };
    context: {
      session: { user: { id: string }; session: { id: string } };
      password: { verify: (p: { hash: string; password: string }) => Promise<boolean> };
    };
  }) {
    const { user, session } = ctx.context.session;
    const password = ctx.body.password;
    if (password === undefined) {
      return { userId: user.id, sessionId: session.id, verifiedPasswordHash: null };
    }
    // Third review of PR #97, M1: no database connection is held while a password is
    // hashed or while a request waits for another of its session (one version held a
    // transaction and a lock across both, and one session could pin the whole pool).
    //
    // Two records, each meaning one thing (fourth review, Low 2: one counter for both had
    // the answer "still being checked" given when nothing was):
    // - `wrong`: the session's wrong passwords of the last quarter of an hour.
    // - one row per check under way, the check's own, written before the hash and deleted
    //   after it, right or wrong. It lapses by itself after a minute, so a process that
    //   died mid-check cannot leave one standing for longer.
    // A check is admitted only while (checks under way, itself included) + wrong stays
    // within WRONG_PASSWORDS_PER_SESSION. It reads the rows first and the wrong ones
    // second, and a check that was wrong records that BEFORE it deletes its row, so every
    // other check is seen in one of the two: however many requests are sent together, at
    // most the bound are hashed and at most the bound of wrong ones answered per window.
    // A request that is not admitted is not hashed, and is told the truth: too many wrong
    // passwords when those alone reach the bound; "still being checked, press once more"
    // only when another check of this session really is under way, which a single correct
    // request never meets. Requests of one session that overlap see each other: when more
    // than the bound overlap, ALL are told to press once more and none is hashed. So
    // whoever keeps a flood of them running on a session (its cookie-holder) keeps that
    // session's own password proofs waiting; another browser, with its own session, is
    // not affected, and a Google proof needs no password check. A check under way for
    // longer than CHECK_UNDER_WAY_MS would no longer be seen; the service ends a request
    // at 60 seconds, so there is none.
    const at = now();
    const prefix = `sign-in-method-checking:${session.id}:`;
    const own = { key: `${prefix}${randomUUID()}`, windowMs: CHECK_UNDER_WAY_MS };
    const wrong = {
      key: `sign-in-method-wrong-password:${session.id}`,
      windowMs: WRONG_PASSWORDS_WINDOW_MS,
    };
    const tooManyWrong = () =>
      new APIError("TOO_MANY_REQUESTS", {
        code: "TOO_MANY_WRONG_PASSWORDS",
        message:
          "Too many wrong passwords from this browser. Sign out and sign in again, then try once more, or wait 15 minutes. If you forgot the password, use Forgot password on the sign-in page.",
      });
    const wrongSoFar = async () => (await peekCounter(db, wrong.key, wrong.windowMs, at)).count;
    if ((await wrongSoFar()) >= WRONG_PASSWORDS_PER_SESSION) throw tooManyWrong();
    await consumeCounter(db, { ...own, max: 1, now: at });
    let verifiedPasswordHash: string;
    try {
      const lapsed = new Date(at.getTime() - CHECK_UNDER_WAY_MS).toISOString();
      const { rows } = await db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM counters
             WHERE key LIKE ${`${prefix.replace(/[\\%_]/g, "\\$&")}%`}
               AND count > 0 AND window_start > ${lapsed}::timestamptz`,
      );
      const underWay = rows[0]?.n ?? 1;
      const before = await wrongSoFar();
      if (before >= WRONG_PASSWORDS_PER_SESSION) throw tooManyWrong();
      if (underWay + before > WRONG_PASSWORDS_PER_SESSION) {
        throw new APIError("TOO_MANY_REQUESTS", {
          code: "PASSWORD_CHECK_IN_PROGRESS",
          message: "Your password is still being checked. Press the button once more.",
        });
      }
      const hash = await currentPasswordHash(db, user.id);
      const right = hash
        ? await hashGate.run(session.id, () => ctx.context.password.verify({ hash, password }))
        : false;
      if (!hash || !right) {
        await consumeCounter(db, { ...wrong, max: Number.MAX_SAFE_INTEGER, now: at });
        throw APIError.from("FORBIDDEN", BASE_ERROR_CODES.INVALID_PASSWORD);
      }
      verifiedPasswordHash = hash;
    } finally {
      // Right, wrong, refused or a fault: this check is no longer under way.
      await db.delete(schema.counters).where(eq(schema.counters.key, own.key));
    }
    return { userId: user.id, sessionId: session.id, verifiedPasswordHash };
  }
  function refuseIdentityChange(why: IdentityChangeRefusal): never {
    if (why === "proof-required") {
      throw new APIError("FORBIDDEN", {
        code: "PROOF_REQUIRED",
        message:
          "Confirm with your password, or sign in with another Google account of this Shoko account and try again within 5 minutes.",
      });
    }
    if (why === "too-many") {
      throw new APIError("TOO_MANY_REQUESTS", {
        code: "TOO_MANY_ALLOWED_AGAIN",
        message: `Google accounts were allowed again ${ALLOW_AGAIN_PER_HOUR} times on this account in the last hour. Wait an hour, then allow this one. Removing a Google account and signing out other browsers still work.`,
      });
    }
    // Not this account's, or not there: one answer.
    throw new APIError("NOT_FOUND", {
      code: "GOOGLE_IDENTITY_NOT_FOUND",
      message: "That Google account is not in the list any more. Reload the page.",
    });
  }
  const signedIn = { method: "POST" as const, use: [sensitiveSessionMiddleware] };
  const removeGoogle = createAuthEndpoint(
    REMOVE_GOOGLE_IDENTITY_ENDPOINT,
    { ...signedIn, body: z.object({ accountId: z.string().min(1).max(200), ...signInMethodBody }) },
    async (ctx) => {
      const change = await removeGoogleIdentity(db, await offeredProof(ctx), ctx.body.accountId);
      if (!change.done) refuseIdentityChange(change.why);
      // A notice, not a step of the removal: a failed send is logged and the removal stands.
      const notice = await notifyGoogleIdentity(
        "google-identity-removed",
        googleIdentityRemovedEmail(ctx.context.session.user.email, webUrl, change.name),
        // A removal is always told, naming the account.
        true,
      );
      return ctx.json({ status: true, notice });
    },
  );
  const allowGoogle = createAuthEndpoint(
    ALLOW_GOOGLE_IDENTITY_ENDPOINT,
    {
      ...signedIn,
      body: z.object({ identityId: z.string().min(1).max(200), ...signInMethodBody }),
    },
    async (ctx) => {
      const change = await allowGoogleIdentity(db, await offeredProof(ctx), ctx.body.identityId);
      if (!change.done) refuseIdentityChange(change.why);
      // L3: who may get in changed, so the address is told now, not only when the identity
      // next signs in.
      const notice = await notifyGoogleIdentity(
        "google-identity-allowed",
        googleIdentityAllowedEmail(ctx.context.session.user.email, webUrl, change.name),
      );
      return ctx.json({ status: true, notice });
    },
  );
  // "Sign out everywhere else": with linking, an earlier holder's sessions keep working and
  // nobody sees them. Same proof; no email (the person did it and sees the count drop).
  const signOutOthers = createAuthEndpoint(
    SIGN_OUT_OTHERS_ENDPOINT,
    { ...signedIn, body: z.object(signInMethodBody) },
    async (ctx) => {
      const change = await signOutOtherSessions(db, await offeredProof(ctx));
      if (!change.done) refuseIdentityChange(change.why);
      return ctx.json({ status: true, ended: change.ended });
    },
  );
  const shokoEndpoints = {
    id: "shoko-verification",
    endpoints: {
      choosePasswordWithLink: choosePassword,
      removeGoogleIdentity: removeGoogle,
      allowGoogleIdentity: allowGoogle,
      signOutOtherSessions: signOutOthers,
    },
  } satisfies BetterAuthPlugin;

  // Issue #62: sign-in with Google, when its OAuth client is configured (google.ts).
  const googleSignIn = { db, logger: authLogger, webUrl, notify: notifyGoogleIdentity };

  /**
   * Whether the authorization under way is one the person approved (D17, client-approval.ts),
   * for the client and return address its request names (kept by hooks.before) and the
   * session's organization. Pressing Allow on the consent page is approving it now: Better
   * Auth authorizes again inside that request, for the address the page named. Asked by
   * `postLogin.shouldRedirect` and by the after-hook rule for `/oauth2/authorize` (#113).
   */
  async function authorizationApproved(
    userId: string,
    organizationId: string | null | undefined,
  ): Promise<boolean> {
    const state = currentRequestState();
    if (state?.consentOrganizationShown) return true;
    return clientApproved(db, {
      clientId: state?.authorizeClientId ?? null,
      userId,
      organizationId: organizationId ?? null,
      redirectUri: state?.authorizeRedirectUri ?? null,
    });
  }

  const auth = betterAuth({
    appName: "Shoko",
    baseURL: webUrl,
    basePath: "/api/auth",
    secret: config.auth.secret,
    trustedOrigins: [webUrl],
    telemetry: { enabled: false },
    // Better Auth's own messages (e.g. "Sign-up attempt for existing email: ...") go
    // through Shoko's logger, which redacts emails, links and errors in production (I7).
    logger: {
      level: config.logLevel,
      log: (level, message, ...args) => {
        const error = args.find((a): a is Error => a instanceof Error);
        // K1: without a Google client, anyone's POST to /sign-in/social is "provider not
        // found": a refusal. With one configured the same line is a fault, and stays one.
        const refusedProvider = !config.google && message.startsWith("Provider not found");
        // A Google sign-in refused its session because its identity had been removed while
        // it was under way (L1): Shoko's refusal, not a fault of creating sessions.
        const refusedSession =
          message === "unable_to_create_session" && currentRequestState()?.googleSignInUndone;
        authLogger[
          (refusedProvider || refusedSession) && level === "error"
            ? "warn"
            : betterAuthLogLevel(level, message, error)
        ](message, error ? { error } : {});
      },
    },
    database: drizzleAdapter(db, { provider: "pg", schema: authSchema, usePlural: true }),
    // The JWT plugin's GET /token would hand out session JWTs; MCP access tokens come
    // only from /oauth2/token.
    disabledPaths: [...DISABLED_PATHS],
    // Every error Better Auth answers with a redirect of its own lands on a page of Shoko's,
    // never on Better Auth's built-in error page (issue #62): the sign-in provider's
    // callback opened twice or with a stale, made-up or missing state, and the authorization
    // server's refusal of an application's request. /auth-error tells the two apart by the
    // code and has words for each (apps/web/lib/auth-error.ts).
    onAPIError: { errorURL: `${webUrl}${AUTH_ERROR_PATH}` },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      // Security review H2/L3: sign-up does not sign in. The new account signs in by
      // opening the verification link, so the response to sign-up is the same whether or
      // not the address already has an account (Better Auth then returns a generic
      // success and calls onExistingUserSignUp instead of creating anything).
      autoSignIn: false,
      // N1: no session before the address is verified. Sign-in refuses an unverified account
      // (403 EMAIL_NOT_VERIFIED, only to someone who knows its password); the session hook
      // below refuses every other way of creating one.
      requireEmailVerification: true,
      onExistingUserSignUp: async ({ user }) => {
        // R1: a never-verified account is re-claimed and gets a verification link
        // (hooks.after), not the "you already have an account" notice.
        if (currentRequestState()?.pendingReclaim?.userId === user.id) return;
        await sendExistingAccountNotice(user.email);
      },
      // Password reset (D20: needs email; off when email can be neither sent nor logged, which
      // production configuration refuses anyway). The link goes straight to the web page with
      // the token, which calls POST /reset-password; Better Auth's GET
      // /reset-password/:token redirect is not used. The token is single-use and expires.
      resetPasswordTokenExpiresIn: RESET_PASSWORD_TOKEN_TTL_S,
      // Signs the account out everywhere (every session row is deleted in the same
      // transaction as the new password). OAuth grants are not sessions and stay (MCP refresh
      // tokens carry offline_access, so they outlive sessions), except below.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword:
        options.sendEmail || canSendEmail(config)
          ? async ({ user, token }) => {
              const link = `${webUrl}/reset-password?token=${encodeURIComponent(token)}`;
              // An account made through Google has no password to reset: the same link
              // sets its first one, and the email says that (issue #62).
              const first = !(await hasPassword(db, user.id));
              // True whatever the account's state: one that has a Google account linked "has
              // signed in with Google" (whether that still works is not known here: its
              // Google address may have changed); one that has neither only lacks a password.
              const google = first && (await signInProviders(db, user.id)).includes("google");
              await deliver(
                "password-reset",
                first
                  ? {
                      to: user.email,
                      subject: "Set a password for your Shoko account",
                      text: `Open this link to choose a password for Shoko:\n\n${link}\n\n${
                        google
                          ? "You have signed in to Shoko with Google and have no password yet. With one you can sign in with this email address."
                          : "Your Shoko account has no password yet. With one you can sign in with this email address."
                      } Choosing it signs you out everywhere.\n\nThe link works for 1 hour, once. If you did not ask for it, ignore this email; nothing changes.`,
                    }
                  : {
                      to: user.email,
                      subject: "Reset your Shoko password",
                      text: `Open this link to choose a new password for Shoko:\n\n${link}\n\nThe link works for 1 hour, once. If you did not ask for it, ignore this email; your password stays as it is.`,
                    },
              );
            }
          : undefined,
      // Opening the reset link proves control of the inbox, as the verification link does,
      // and the password is now one the inbox owner chose, so the address counts as verified
      // (also when a verification link was opened in a browser that did not sign up, F1: that
      // is how such an address gets verified).
      // Verifying revokes what the account set up before, as at link verification: an
      // account nobody had verified cannot have any of it today (no session before
      // verification), but one from before that rule may.
      onPasswordReset: async ({ user }) => {
        const state = currentRequestState();
        if (!user.emailVerified) {
          // R4: verify only if, under the address lock, the credential still holds the
          // password this reset set (a sign-up re-claiming the address in between wins).
          // The hash is read and checked here, with no lock and no transaction held; the
          // lock then only compares (third review of PR #97: no connection across a hash).
          const check = state?.resetPasswordCheck;
          const stored = await currentPasswordHash(db, user.id);
          const ours = stored && check ? await check(stored) : false;
          const outcome = await verifyAfterReset(db, {
            userId: user.id,
            email: user.email,
            passwordHash: ours ? stored : null,
          });
          if (outcome === "changed") {
            throw new APIError("CONFLICT", {
              code: "SIGN_UP_CHANGED",
              message:
                "Someone signed up with this address while you were choosing a password. Open the newest link we emailed you and choose your password again.",
            });
          }
          if (outcome === "verified") {
            const revoked = await revokeEverythingFor(db, user.id, { sessions: false });
            if (state && revoked.oauth + revoked.apiKeys > 0) state.agentsDisconnected = true;
            // F1: this reset verified the address with a password its inbox owner chose;
            // the person is signed in (hooks.after).
            if (state) state.resetVerified = true;
          }
        } else {
          // R5: the password was chosen; other reset links still out there stop working.
          await forgetResetTokens(db, user.id);
        }
        if (state) state.resetUserId = user.id;
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      // A sign-in attempt on an unverified account does not send a link; the sign-in page
      // offers to send it again (limited per address and per client address).
      sendOnSignIn: false,
      // Opening the link verifies the address and signs the person in.
      autoSignInAfterVerification: true,
      expiresIn: 24 * 60 * 60,
      // F1/F2: a verification link never activates a password that the person opening it
      // did not set. The browser that made the sign-up presents its secret (sign-up-proof.ts)
      // and verifies with its password; any other browser verifies nothing and is sent to
      // choose a password, which verifies the address, revokes everything and signs in.
      // R4: the check and the verification are one step under the address lock
      // (verifyWithProof), so a sign-up re-claiming the address cannot slip in between.
      // R5: nothing is created on this GET; the password page posts the link's token.
      beforeEmailVerification: async (user, request) => {
        const secret = readCookie(request?.headers.get("cookie"), proofCookie);
        if (await verifyWithProof(db, { userId: user.id, email: user.email, secret })) return;
        const url = request ? new URL(request.url) : null;
        const query = new URLSearchParams({ token: url?.searchParams.get("token") ?? "" });
        const next = url?.searchParams.get("callbackURL");
        if (next) query.set("next", next);
        throw new APIError("FOUND", undefined, {
          location: `${webUrl}${CHOOSE_PASSWORD_PATH}?${query.toString()}`,
        });
      },
      // N1: verifying signs out every session (the person who opened the link is signed in
      // afterwards), disconnects OAuth clients and revokes the account's API keys.
      afterEmailVerification: async (user) => {
        await revokeEverythingFor(db, user.id);
      },
      sendVerificationEmail: async ({ user, url }) => {
        // Third review, R5: this runs after the sign-up's writes, and the address may have
        // been verified in between (taken over through Google). Nobody is asked to verify
        // an address that is verified.
        if ((await findAccountByEmail(db, user.email))?.emailVerified) return;
        // F1: a sign-up over its address's email budget sends nothing (it still re-claims a
        // never-verified account). Resends have their own budget (hooks.before).
        if (currentRequestState()?.signUpEmailAllowed === false) return;
        await deliver("verification", {
          to: user.email,
          subject: "Verify your email for Shoko",
          text: `Open this link to verify your email address and sign in to Shoko:\n\n${safeVerificationCallback(url)}\n\nThe link works for 24 hours. If you did not create a Shoko account, ignore this email.`,
        });
      },
    },
    rateLimit: {
      enabled: options.rateLimit ?? config.isProduction,
      // Cloud Run runs several instances; memory storage would be per instance.
      storage: "database",
    },
    advanced: {
      ...(options.originCheck === undefined ? {} : { disableOriginCheck: !options.originCheck }),
      useSecureCookies: webUrl.startsWith("https://"),
      // L6: only the address apps/web/proxy.ts derived from Google's X-Forwarded-For entry.
      // N6: IPv6 clients count by their /64 (Better Auth's default, stated here on purpose;
      // Shoko's own limits do the same with rateLimitKeyForIp).
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER], ipv6Subnet: 64 },
    },
    // Sign-up source (first touch): the sign-up form sends it as `signupSource`, which
    // Better Auth maps onto users.signup_source. It is only ever set at creation (below).
    user: {
      additionalFields: {
        signupSource: { type: "string", required: false, input: true, returned: false },
      },
      // Issue #62: the gate for every identity a provider asserts (a new account, a link to
      // an existing one, a returning sign-in). Better Auth refuses when it returns an error,
      // and when it throws.
      validateUserInfo: (data, ctx) =>
        admitIdentity(
          googleSignIn,
          data as IdentityToAdmit,
          ctx.headers?.get(CLIENT_IP_HEADER) ?? null,
        ),
    },
    // Issue #87: which Google identity started the session (set by the session hook below,
    // never by a client, never returned to one).
    session: {
      additionalFields: {
        googleAccountId: { type: "string", required: false, input: false, returned: false },
      },
    },
    socialProviders: googleProviderConfig(config, googleSignIn),
    account: {
      // Shoko keeps no Google token (see databaseHooks.account), so there is nothing to
      // refresh on a returning sign-in.
      updateAccountOnSignIn: false,
      // A Google account is linked to the existing account with the same address when both
      // sides verified it (google.ts). No provider is "trusted": that setting would link on
      // an address the provider has not verified. Never across different addresses.
      accountLinking: { enabled: true, allowDifferentEmails: false },
    },
    databaseHooks: {
      user: {
        update: {
          // First touch wins: the field is writable by the sign-up body, never by update-user.
          before: async (data) => {
            if (!("signupSource" in data)) return;
            // undefined, not removed: Better Auth merges what the hook returns over `data`.
            return { data: { ...data, signupSource: undefined } };
          },
        },
        create: {
          // Whatever the browser sent is checked here; an invalid value is dropped, not stored.
          // An account made through Google has it from the sign-in page, carried in the
          // signed state of the trip to Google (issue #62).
          before: async (user) => ({
            data: {
              ...user,
              signupSource:
                parseSignupSource((user as { signupSource?: unknown }).signupSource) ??
                (await googleSignupSource()),
            },
          }),
          // Better Auth runs this after the writes of the request that created the user
          // (it queues after-hooks to the end of its `runWithTransaction` block). There is no
          // transaction around those writes: the drizzle adapter runs without one, so each is
          // committed as it happens and anything may have changed in between (see
          // `alignPersonalOrganization`). Create the personal organization, then make it
          // active on the sessions created so far.
          after: async (user) => {
            // F1: the sign-up binds its browser's secret to this account (hooks.after).
            const state = currentRequestState();
            if (state) state.createdUserId = user.id;
            const org = personalOrganizationFor(user);
            const created = await auth.api.createOrganization({
              body: {
                name: org.name,
                slug: org.slug,
                userId: user.id,
                keepCurrentActiveOrganization: true,
              },
            });
            // N1 (second review of issue #62): this hook runs after the sign-up's inserts,
            // and the account may have been taken over or re-claimed since; the organization
            // gets the name the user row has now, not the one this sign-up asked for.
            if (created?.id) {
              await alignPersonalOrganization(db, { userId: user.id, organizationId: created.id });
            }
            if (created?.id) {
              await db
                .update(schema.sessions)
                .set({ activeOrganizationId: created.id })
                .where(
                  and(
                    eq(schema.sessions.userId, user.id),
                    isNull(schema.sessions.activeOrganizationId),
                  ),
                );
            }
          },
        },
      },
      account: {
        create: {
          // Issue #62: Shoko asks a sign-in provider who the person is and nothing else, so
          // no provider token is ever written: not when an account row is created, and not
          // when one is updated (below), whichever endpoint or plugin does the writing.
          before: async (account) => ({ data: { ...account, ...NO_PROVIDER_TOKENS } }),
          // Review 5, B: the creating sign-up's proof is bound right after its credential
          // exists, under the address lock, and only to the exact hash it created.
          after: async (account) => {
            const state = currentRequestState();
            // Issue #87: a Google identity was linked to an existing account (the gate
            // admitted it as a link).
            if (account.providerId === GOOGLE_PROVIDER_ID && state?.googleLinking) {
              state.googleLinking = false;
              // L1: the account's owner may have removed this identity after the callback
              // looked. Decided again under the address lock; a link for a removed identity
              // is undone, and the session hook below then refuses the sign-in.
              const undone = await refuseRemovedGoogleLink(db, {
                userId: account.userId,
                accountId: account.id,
                googleAccountId: account.accountId,
              });
              if (undone) {
                state.googleSignInUndone = true;
                return;
              }
              // The address is told that it has a new way in.
              const [owner] = await db
                .select({ email: schema.users.email })
                .from(schema.users)
                .where(eq(schema.users.id, account.userId))
                .limit(1);
              if (owner) {
                // Every link is told, by name, and never folded (sixth review: an addition
                // must always be emailed). The gate bounds links per account per hour.
                await notifyGoogleIdentity(
                  "google-identity-added",
                  googleIdentityAddedEmail(owner.email, webUrl, state.googleIdentity?.name),
                  true,
                );
              }
              return;
            }
            const password = (account as { password?: string | null }).password;
            if (
              !state?.signUpSecret ||
              !state.signUpEmail ||
              account.providerId !== "credential" ||
              !password
            ) {
              return;
            }
            await storeCreatorProof(db, {
              userId: account.userId,
              email: state.signUpEmail,
              passwordHash: password,
              secret: state.signUpSecret,
            });
          },
        },
        update: {
          before: async (account) => {
            const touched = Object.keys(NO_PROVIDER_TOKENS).some((field) => field in account);
            return touched ? { data: { ...account, ...NO_PROVIDER_TOKENS } } : undefined;
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            // N1: no session for an address nobody has verified, whatever path asks for one.
            const [user] = await db
              .select({ verified: schema.users.emailVerified })
              .from(schema.users)
              .where(eq(schema.users.id, session.userId))
              .limit(1);
            if (!user?.verified) return false;
            const orgId = await firstOrganizationIdForUser(db, session.userId);
            // Issue #87: a session a Google sign-in starts carries which identity it was
            // (Settings marks it; a fresh one is proof for removing another).
            const state = currentRequestState();
            const google = state?.googleIdentity;
            const googleAccountId = google
              ? await recordGoogleSignIn(db, { userId: session.userId, ...google })
              : null;
            // L1: a Google sign-in whose identity is not linked to this account (it was
            // removed while the sign-in was under way) gets no session.
            if (google && !googleAccountId) {
              state.googleSignInUndone = true;
              return false;
            }
            return { data: { ...session, activeOrganizationId: orgId, googleAccountId } };
          },
          // L1, the other half: the link may go between the look above and the insert. Under
          // the address lock, which a removal holds until it commits, a session whose
          // identity is not linked any more is deleted again, before its cookie is sent.
          after: async (session) => {
            const state = currentRequestState();
            const google = state?.googleIdentity;
            if (!google) return;
            const kept = await confirmGoogleSession(db, {
              userId: session.userId,
              sessionId: session.id,
              googleAccountId: google.googleAccountId,
            });
            if (!kept) state.googleSignInUndone = true;
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Every redirect target a caller can hand Better Auth, on every endpoint, in the
        // query or the body, must be a path on this site by the one rule (site-path.ts).
        // Better Auth's own check of these fields is not relied on: it is off under
        // NODE_ENV=test (then `//host` and `/<TAB>/host` pass), and when it is on, as in
        // production, 1.7.27 accepts a dot segment (`/.//host`, `/%2e//host`, `/x/..//host`)
        // that its `appendQueryParams` then normalises into `//host`. A verification
        // link is answered like any dead link; anything else is refused before any counter,
        // hold or lookup, with the same answer for every address. What passes is replaced
        // by its normalised form, so Better Auth never redirects to the caller's own text.
        for (const source of [ctx.query, ctx.body] as (Record<string, unknown> | undefined)[]) {
          if (!source || typeof source !== "object") continue;
          for (const field of REDIRECT_TARGET_FIELDS) {
            if (source[field] === undefined) continue;
            const path = sitePath(source[field], webUrl);
            if (path === null) {
              if (ctx.path === "/verify-email") {
                // Someone who is signed in is where they wanted to be: the dashboard, not
                // the sign-in form.
                const session = await getSessionFromCtx(ctx).catch(() => null);
                throw ctx.redirect(
                  session ? `${webUrl}/app` : `${webUrl}/sign-in?notice=verification_link`,
                );
              }
              throw APIError.from("FORBIDDEN", BASE_ERROR_CODES.INVALID_CALLBACK_URL);
            }
            source[field] = path;
          }
        }
        // F3, N2: text that would not be stored exactly as sent (a NUL, which Postgres
        // refuses; a lone surrogate, which the driver replaces). Refused on every endpoint
        // before anything is counted or looked up.
        if (hasUnstorableText(ctx.body) || hasUnstorableText(ctx.query)) throw invalidBody();
        // Gap C: while email is down, every email-sending request answers the same retry
        // message before anything is looked up or created (see email-delivery.ts).
        if (EMAIL_PATHS.has(ctx.path) && (await inEmailOutage(db))) throw emailNotSent();
        // RFC 7009 revocation for public MCP clients; see revocation.ts for why Better
        // Auth's own endpoint is not used.
        if (ctx.path === "/oauth2/revoke") {
          const result = await revokeToken(db, tokens, {
            body: ctx.body as Record<string, unknown> | undefined,
            authorization: ctx.headers?.get("authorization") ?? null,
          });
          return new Response(result.body === null ? null : JSON.stringify(result.body), {
            status: result.status,
            headers: {
              "Cache-Control": "no-store",
              ...(result.body === null ? {} : { "Content-Type": "application/json" }),
              ...result.headers,
            },
          });
        }
        // Issue #146: a registration is anonymous, whoever sends it. With a session Better
        // Auth makes the registrant the client's owner (who may manage it) and allows the
        // client_credentials grant. Shoko has no use for either, so the session's cookie is
        // not passed on and the client is created exactly as one without a session.
        if (ctx.path === "/oauth2/register") {
          // Issue #295 (D10): only return addresses a real MCP client needs. Refused before
          // anything is stored, and alike with or without a session.
          const refused = refusedRegistrationRedirect(ctx.body);
          if (refused !== null) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_redirect_uri",
              error_description: refusedRegistrationDescription(refused, webUrl),
            });
          }
          return { context: { headers: new Headers({ cookie: "" }) } };
        }
        // The organization the page showed. A connection is bound to the session's active
        // organization at the moment Allow is pressed, and that can differ from what the
        // person is looking at: they switched in another tab, or a switch reached the server
        // and its answer was lost. So Allow has to name the organization it means: the
        // consent page sends the one it shows, it is kept for `consentReferenceId` below,
        // which refuses when the session holds another, and an Allow that names none grants
        // nothing here.
        // Deny grants nothing and needs no name.
        if (ctx.path === "/oauth2/consent") {
          const shown = ctx.headers?.get(CONSENT_ORGANIZATION_HEADER)?.trim();
          const accepting = (ctx.body as { accept?: unknown } | undefined)?.accept === true;
          if (accepting && !shown) {
            // Answered as "go to the consent page" rather than as an error: the consent page
            // of a release before this rule names no organization and shows an error without
            // ever being loaded again, but it does follow a `url` it is given. Sent back to
            // its own address it comes up as the current page, which names the organization.
            // Nothing is granted, and the address is this site's consent page whatever the
            // query holds (the page checks the query's signature itself).
            const query = (ctx.body as { oauth_query?: unknown }).oauth_query;
            return new Response(
              JSON.stringify({
                url: `${webUrl}/consent${typeof query === "string" && query ? `?${query}` : ""}`,
                redirect: true,
              }),
              {
                status: 200,
                headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
              },
            );
          }
          const state = currentRequestState();
          if (shown && state) state.consentOrganizationShown = shown;
        }
        // Research 1.4 / risk 4: without `resource`, the provider issues an opaque token
        // that the MCP server cannot verify. Refuse up front with RFC 8707 invalid_target.
        if (ctx.path === "/oauth2/authorize") {
          // Issue #99: kept for `authorizationApproved`, which `postLogin.shouldRedirect`
          // and the after-hook rule of #113 ask. Better Auth's own continuations (after
          // sign-in, after Allow) reach the endpoint through this hook too.
          const state = currentRequestState();
          if (state) {
            state.authorizeClientId = authorizationClientId(ctx);
            // Issue #145: and the return address it names, for the same decision.
            state.authorizeRedirectUri = authorizationRedirectUri(ctx);
          }
          const resource = ctx.query?.resource;
          if (!resource) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_target",
              error_description: `The resource parameter is required. Use ${config.mcp.resource}`,
            });
          }
        }
        // H2/N6: sign-ups per client address (L6: the proxy-derived header, IPv6 by /64) and
        // globally, counting only attempts Better Auth will answer with an account. N1: a
        // never-verified account at the address is replaced by this sign-up.
        if (ctx.path === "/sign-up/email") {
          const state = currentRequestState();
          if (state) state.signUpAttempt = true;
          await beforeSignUp(ctx);
        }
        // F2: sign-in answers an unverified account exactly as a wrong password, whatever
        // password was given: nobody learns whether their password is the one on an account
        // waiting for verification (it told a squatter when the owner had signed up). The
        // password is still checked against the stored hash, so the timing matches too.
        if (ctx.path === "/sign-in/email") await refuseUnverifiedSignIn(ctx);
        // Issue #62: what a client may ask of the trip to Google. Better Auth's endpoint
        // also takes `scopes` and `additionalParams` (more Google access, `access_type`,
        // `hd`), `idToken` (no redirect at all), `loginHint`, `requestSignUp` and more; Shoko's
        // button sends none of them, so a request that names anything else is refused. Shoko
        // then asks for openid, email and profile, whatever was posted.
        if (ctx.path === "/sign-in/social") {
          const body = (ctx.body ?? {}) as Record<string, unknown>;
          const extra = Object.keys(body).filter((field) => !SIGN_IN_SOCIAL_FIELDS.has(field));
          if (extra.length > 0 || body.provider !== GOOGLE_PROVIDER_ID) {
            throw new APIError("BAD_REQUEST", {
              code: "SIGN_IN_REQUEST_NOT_ALLOWED",
              message: "Sign in through the Continue with Google button.",
            });
          }
          // First touch, as for an email sign-up: checked here, carried in the signed state.
          const signupSource = parseSignupSource(body.signupSource);
          if (signupSource) await addOAuthServerContext({ signupSource });
          // N4: the query of the page the button is on (its `next`, an MCP authorization in
          // progress). Not a redirect target: on a refusal it is put back, re-encoded, behind
          // the fixed path the person returns to, so an authorization with any `state`
          // survives the trip. Kept server-side in the signed state, never in a URL to Google.
          if (body.returnQuery !== undefined) {
            if (!isAcceptableReturnQuery(body.returnQuery)) throw invalidBody();
            await addOAuthServerContext({ returnQuery: body.returnQuery });
          }
        }
        // F3: the same for the profile a signed-in person edits through Better Auth.
        if (ctx.path === "/update-user") {
          const body = (ctx.body ?? {}) as { name?: unknown; image?: unknown };
          if (
            (body.name !== undefined && !isAcceptableName(body.name)) ||
            !isAcceptableImage(body.image)
          ) {
            throw invalidBody();
          }
        }
        // ...and for an organization's name and slug set through Better Auth's own endpoints
        // (the dashboard's forms have their own, stricter rule: 60 characters). 80 here,
        // because a personal organization is named after its person.
        if (ctx.path === "/organization/create" || ctx.path === "/organization/update") {
          const body = (ctx.body ?? {}) as { name?: unknown; slug?: unknown; data?: unknown };
          const fields = ctx.path === "/organization/update" ? (body.data ?? {}) : body;
          const { name, slug } = fields as { name?: unknown; slug?: unknown };
          if (
            (name !== undefined && (!isAcceptableName(name) || name.trim() === "")) ||
            (slug !== undefined && (!isAcceptableName(slug) || slug.trim() === ""))
          ) {
            throw invalidBody();
          }
        }
        // The provider's callback: the client address counts sign-ups (google.ts).
        if (ctx.path === "/callback/:id") {
          const state = currentRequestState();
          if (state) state.clientIp = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
        }
        // H2: inviting people needs a verified email, also through Better Auth's own
        // endpoint (the dashboard checks it too).
        if (ctx.path === "/organization/invite-member") {
          const session = await getSessionFromCtx(ctx);
          if (session && !session.user.emailVerified) {
            throw new APIError("FORBIDDEN", {
              code: "EMAIL_NOT_VERIFIED",
              message: "Verify your email address before inviting people.",
            });
          }
          // #375: an organization at its member limit takes no new invitation, nor one
          // sent again (Better Auth's resend runs no organization hook; its re-invite would
          // cancel the earlier invitation before any hook). Checked here, before Better
          // Auth acts, and only for someone who may invite: anyone else gets Better Auth's
          // own refusal and learns nothing about the organization.
          const organizationId =
            (ctx.body as { organizationId?: unknown } | undefined)?.organizationId ||
            session?.session.activeOrganizationId;
          if (session && typeof organizationId === "string") {
            const roles = await getMemberRoles(db, session.user.id, organizationId);
            if (roles && rolesCan(roles, "member.manage")) {
              const reader = rolesCan(roles, "billing.manage") ? "owner" : "other";
              await refuseAtMemberLimit(db, memberLimit, organizationId, reader);
            }
          }
        }
        // H2: the verification email can be asked for by anyone for any address; limit
        // how often one address receives it.
        // F1: its own budget, so resends cannot spend what the owner's sign-up needs; and a
        // resent link is harmless: only the browser that signed up verifies with its password.
        if (ctx.path === "/send-verification-email") {
          // Review 5, A: count only what Better Auth will act on: an address it accepts, and
          // no session (with one, it never emails any other address: EMAIL_MISMATCH).
          // Review 6, F1: an address Shoko cannot key is refused, never served unlimited.
          const email = requireAddressKey((ctx.body as { email?: unknown } | undefined)?.email);
          const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
          const session = await getSessionFromCtx(ctx).catch(() => null);
          const ledger = ledgerFor(ctx.path);
          if (!session && !(await underResendLimit(db, email, ip, ledger))) {
            throw new APIError("TOO_MANY_REQUESTS", {
              code: "TOO_MANY_EMAILS",
              message: "Too many emails were sent to this address. Try again in an hour.",
            });
          }
        }
        // Better Auth limits reset requests per client address (3 a minute, production
        // only); this limits them per address, counted whether or not it has an account.
        // R4: a reset on a never-verified account verifies it only if the credential still
        // holds this password when onPasswordReset runs (under the address lock).
        if (ctx.path === "/reset-password") {
          const state = currentRequestState();
          const newPassword = (ctx.body as { newPassword?: unknown } | undefined)?.newPassword;
          if (state && typeof newPassword === "string") {
            state.resetPasswordCheck = (hash) =>
              ctx.context.password.verify({ hash, password: newPassword });
          }
        }
        if (ctx.path === "/request-password-reset") {
          const email = requireAddressKey((ctx.body as { email?: unknown } | undefined)?.email);
          const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
          const ledger = ledgerFor(ctx.path);
          if (!(await underResetLimit(db, email, ip, ledger))) {
            throw new APIError("TOO_MANY_REQUESTS", {
              code: "TOO_MANY_EMAILS",
              message: "Too many requests for this address. Try again in an hour.",
            });
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const requestState = currentRequestState();
        // Review 6: the ledger belongs to the endpoint whose before-hook filled it; an
        // endpoint called inside it (Better Auth's createOrganization at sign-up, say) runs
        // these hooks too and must not give anything back.
        const ownLedger = requestState?.ledgerPath === ctx.path ? requestState.ledger : undefined;
        // Review 5, A: a request Better Auth refused gives back every budget and slot it took.
        if (ctx.context.returned instanceof Error && ownLedger?.length) {
          await refundAll(db, ownLedger);
        }
        // F1: every accepted sign-up hands the browser a secret, also for an address with a
        // verified account (stored nowhere then), so the answer is the same for every address.
        // Only the account this sign-up created or re-claimed gets it bound (sign-up-proof.ts;
        // a re-claim bound it under the address lock already, R4).
        // The address this sign-up held while it created its account (google.ts, rule 6).
        // One that lost it to another creator made nothing and sent nothing: every slot and
        // budget it took goes back (F7).
        if (ctx.path === "/sign-up/email") {
          await releaseAddressInFlight(db);
          if (requestState?.addressHoldLost && ownLedger?.length) await refundAll(db, ownLedger);
        }
        if (ctx.path === "/sign-up/email" && !(ctx.context.returned instanceof Error)) {
          const state = requestState;
          const secret = state?.signUpSecret ?? newSignUpSecret();
          // R1: re-claim the never-verified account now that Better Auth accepted the
          // request (it answered it as an existing address, which sends no link), and send
          // the verification link (within the sign-up email budget). Review 6, F3: a failed
          // send is remembered (emailFailed) and answered below exactly as on the other
          // paths: same cookie, status, body and refunds.
          const reclaim = state?.pendingReclaim;
          if (reclaim && state?.signUpEmail) {
            const userId = await reclaimNeverVerifiedAccount(db, {
              email: state.signUpEmail,
              name: reclaim.name,
              passwordHash: await ctx.context.password.hash(reclaim.password),
              signupSource: reclaim.signupSource,
              secret,
            });
            const user = userId ? await ctx.context.internalAdapter.findUserById(userId) : null;
            try {
              if (user) await sendVerificationEmailFn(ctx, user);
              // An account from before email verification that holds a library or another
              // member is not re-claimed; its owner gets the usual notice instead.
              else await sendExistingAccountNotice(state.signUpEmail);
            } catch (error) {
              if (!state.emailFailed) throw error;
            }
          }
          ctx.setCookie(proofCookie, secret, {
            httpOnly: true,
            secure: webUrl.startsWith("https://"),
            sameSite: "lax",
            path: "/",
            maxAge: SIGN_UP_PROOF_MAX_AGE_S,
          });
        }
        // N2 (fifth review): what an accepted sign-up answers is decided here, once. Better
        // Auth echoes the user row for a new address and a made-up one for a known address;
        // the two differ in ways a request can provoke. Nothing of Shoko's reads that body,
        // so every accepted sign-up answers the same bytes, whatever the address's state.
        const acceptedSignUp =
          ctx.path === "/sign-up/email" && !(ctx.context.returned instanceof Error);
        // Gap C: Better Auth swallows most send failures and answers 200; answer the retry
        // message instead. The same answer for every address (see email-delivery.ts).
        if (EMAIL_PATHS.has(ctx.path) && requestState?.emailFailed) {
          // Review 6, F2: nothing was sent, so the address's email budgets are given back;
          // the sign-up slots are not (Better Auth accepted the request, and on every path
          // alike, so the allowance a client watches says nothing about the address).
          if (ownLedger?.length) await refundAll(db, ownLedger, isEmailBudgetKey);
          if (ctx.path === "/sign-up/email" && requestState.emailRejected) {
            // The provider refused the address itself (not an outage): an account just
            // created for it can never be verified, so it goes, and the network is counted.
            if (requestState.createdUserId) {
              await deleteUnverifiedAccount(db, requestState.createdUserId);
            }
            const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
            if (ip) await recordRejectedAddress(db, ip);
          }
          throw emailNotSent();
        }
        if (acceptedSignUp) return ctx.json({ status: true });
        // I-8: after a reset, its page may disconnect everything without a session.
        const reset = ctx.path === "/reset-password" ? currentRequestState() : undefined;
        if (reset?.resetUserId) {
          // F1: a reset that verified the address (the inbox owner chose this password) signs
          // the person in, as opening the verification link would have.
          let signedIn = false;
          if (reset.resetVerified) {
            const user = await ctx.context.internalAdapter.findUserById(reset.resetUserId);
            const session = user
              ? await ctx.context.internalAdapter.createSession(reset.resetUserId)
              : null;
            if (user && session) {
              await setSessionCookie(ctx, { session, user: { ...user, emailVerified: true } });
              signedIn = true;
            }
          }
          return ctx.json({
            status: true,
            ...(reset.agentsDisconnected ? { agentsDisconnected: true } : {}),
            ...(signedIn ? { signedIn: true } : {}),
            disconnectToken: await createDisconnectToken(db, reset.resetUserId),
          });
        }
        // Issue #62: the provider's callback has answered. Give back the address it held,
        // and when Better Auth refused to link before Shoko's gate was asked, say why.
        if (ctx.path === "/callback/:id") {
          await releaseAddressInFlight(db);
          // A redirect is a thrown Better Call error that carries the response headers.
          const headers = (ctx.context.returned as { headers?: unknown } | undefined)?.headers;
          const location = headers instanceof Headers ? headers.get("location") : null;
          const instead = withReturnQuery(
            refusalRedirect(location, webUrl) ?? location,
            webUrl,
            await googleReturnQuery(),
          );
          // L1: the identity was removed while this sign-in was under way; whatever it had
          // made is gone again. Its browser is told, and holds no session.
          if (requestState?.googleSignInUndone) {
            // The session row is gone; so is the cookie Better Auth had set for it.
            deleteSessionCookie(ctx);
            throw ctx.redirect(`${webUrl}/sign-in?error=${GOOGLE_SIGN_IN_ERRORS.identityRemoved}`);
          }
          if (instead && instead !== location) throw ctx.redirect(instead);
          // F4: the Google account moved here from another Shoko account. A person landing
          // on the dashboard's front page lands on Settings, Account instead, which says so.
          if (requestState?.googleMoved && location === "/app") {
            throw ctx.redirect(`${webUrl}/app/settings/account#profile`);
          }
        }
        // A verification link that signed nobody in (used, expired, malformed, or its address
        // was verified another way, by Google say) used to land on the page it named, which
        // sent the signed-out person to sign-in without a word. One notice for every such
        // case, so it says nothing about the address (journey finding J9).
        if (ctx.path === "/verify-email") {
          const headers = (ctx.context.returned as { headers?: unknown } | undefined)?.headers;
          const location = headers instanceof Headers ? headers.get("location") : null;
          const signedIn =
            headers instanceof Headers &&
            headers
              .getSetCookie()
              .some((c) => c.startsWith(`${ctx.context.authCookies.sessionToken.name}=`));
          if (
            location &&
            !signedIn &&
            !location.startsWith(`${webUrl}${CHOOSE_PASSWORD_PATH}`) &&
            !(await getSessionFromCtx(ctx).catch(() => null))
          ) {
            const query = new URLSearchParams({ notice: "verification_link" });
            // Where the link meant to go, if that is a path on this site (the sign-in page
            // checks `next` again, with the same function).
            const next = sitePath(location.split(/[?#]/)[0], webUrl);
            if (next) query.set("next", next);
            throw ctx.redirect(`${webUrl}/sign-in?${query.toString()}`);
          }
        }
        // Issue #113 (#69, D17): the authorization endpoint sends nobody to the address of
        // a client the person has not approved. Better Auth sends its errors (an unknown
        // scope, no PKCE, `prompt=none`, `response_type=token`, another resource, ...) to
        // the request's registered redirect URI before it looks at the session, so with open
        // registration a link on Shoko's site sent anyone to any address. Decided where the
        // endpoint answers, for every answer that would leave the site, whatever produced
        // it: unless the person approved the client at that address (the check that skips
        // the consent page), the browser lands on Shoko's error page with the error's code,
        // and nothing of the request (its state, the description, the address). Better
        // Auth gives a code there only once that check passed, or inside the Allow, so this
        // changes only errors. No exceptions, for loopback or a vendor's callback either
        // (kb/research/mcp-and-auth.md, 2026-11-27, "Recommendation"). The approval asked
        // is for the address the request names (`authorizeRedirectUri`), which is where
        // Better Auth answers while no `requestUriResolver` (PAR) is configured; turning one
        // on means checking the answer's actual destination instead (review of PR #308).
        if (ctx.path === "/oauth2/authorize") {
          const answer = authorizeAnswer(ctx.context.returned);
          if (answer && leavesSite(answer.url, webUrl)) {
            const session = await getSessionFromCtx(ctx).catch(() => null);
            const approved =
              session !== null &&
              (await authorizationApproved(
                session.user.id,
                session.session.activeOrganizationId as string | null | undefined,
              ));
            if (!approved) {
              const page = `${webUrl}${AUTH_ERROR_PATH}?${new URLSearchParams({
                error: errorCodeOf(answer.url),
                from: "application",
              })}`;
              if (answer.json) return ctx.json({ redirect: true, url: page });
              throw ctx.redirect(page);
            }
          }
        }
        // An error of the authorization server that has no application address to go to
        // lands on Shoko's error page; say there that it came from an application's request
        // (the page words an unknown code accordingly). Only wording depends on it.
        if (ctx.path.startsWith("/oauth2/")) {
          const headers = (ctx.context.returned as { headers?: unknown } | undefined)?.headers;
          const location = headers instanceof Headers ? headers.get("location") : null;
          if (location?.startsWith(`${webUrl}${AUTH_ERROR_PATH}?`) && !location.includes("from=")) {
            throw ctx.redirect(`${location}&from=application`);
          }
        }
        // Issue #145: an Allow Better Auth accepted covers the return address its page
        // showed. The address comes from the signed query the page was given (Better Auth
        // verified it, or refused the Allow); the organization is the one the page named,
        // which consentReferenceId checked is the session's and bound the consent to.
        if (
          ctx.path === "/oauth2/consent" &&
          !(ctx.context.returned instanceof Error) &&
          (ctx.body as { accept?: unknown } | undefined)?.accept === true
        ) {
          const signed = await getOAuthProviderState();
          const query = new URLSearchParams(signed?.query ?? "");
          const clientId = query.get("client_id");
          const redirectUri = query.get("redirect_uri");
          const organizationId = requestState?.consentOrganizationShown;
          const session = await getSessionFromCtx(ctx);
          if (clientId && redirectUri && organizationId && session) {
            await recordAllowedReturnAddress(
              db,
              { clientId, userId: session.user.id, organizationId },
              redirectUri,
            );
          }
        }
        // Better Auth's leave endpoint runs no organization hook, so a member who left
        // would keep their group rows and get them back if invited again.
        if (ctx.path === "/organization/leave") {
          const left = ctx.context.returned as { userId?: unknown; organizationId?: unknown };
          if (typeof left?.userId === "string" && typeof left.organizationId === "string") {
            await removeFromAllGroups(db, {
              userId: left.userId,
              organizationId: left.organizationId,
            });
          }
        }
      }),
    },
    plugins: [
      organization({
        // Roles: owner, admin, member (plugin defaults).
        creatorRole: "owner",
        // POST /organization/delete would drop the organization (and its libraries by
        // cascade) without deleting their search indexes. Deletion goes through the
        // dashboard, which keeps the row until the worker has removed every index
        // (security review H1).
        disableOrganizationDeletion: true,
        // H2: only an account whose email is verified (and matches) can accept or reject.
        requireEmailVerificationOnInvitation: true,
        // H2: at most 3 organizations created per person (the personal one included), on
        // every path that creates one: sign-up, the dashboard and POST /organization/create.
        organizationLimit: async (user) =>
          (await organizationsCreatedBy(db, user.id)) >= MAX_ORGANIZATIONS_PER_USER,
        // #375: members are limited by `memberLimit` (member-limit.ts) and nothing else.
        // Better Auth's own default would cap every organization at 100 on accepting and on
        // addMember, paid ones included; a paid organization has no member limit (D33).
        membershipLimit: async () => Number.POSITIVE_INFINITY,
        invitationExpiresIn: 7 * 24 * 60 * 60,
        cancelPendingInvitationsOnReInvite: true,
        // N5: invitation emails are budgeted per recipient, sender and organization (and
        // globally), carry the names only as quoted untrusted text under a fixed subject, and
        // never fail the invitation: the dashboard always shows its link, and says when the
        // email was not sent (RequestState.invitationEmail).
        sendInvitationEmail: async ({ email, id, organization: org, inviter }) => {
          const state = currentRequestState();
          const refusal = await invitationEmailRefusal(db, {
            to: email,
            senderId: inviter.user.id,
            senderCreatedAt: new Date(inviter.user.createdAt),
            organizationId: org.id,
          });
          if (refusal) {
            authLogger.info("invitation email not sent: over a limit", { limit: refusal });
            if (state) state.invitationEmail = "limited";
            return;
          }
          const outcome = await deliverInvitation(
            invitationEmail({
              to: email,
              organizationName: org.name,
              inviterName: inviter.user.name,
              link: `${webUrl}/accept-invitation/${id}`,
            }),
            org.id,
          );
          if (state) state.invitationEmail = outcome;
        },
        organizationHooks: {
          // Every organization starts with an Everyone group holding its creator. This
          // covers the personal organization made at sign-up (it goes through
          // createOrganization too).
          afterCreateOrganization: async ({ organization: org, user }) => {
            // H2: who created it; the free allowance and the organization limit count this.
            // The limit is checked again here under a per-person lock (organizationLimit runs
            // before the organization exists, so concurrent creations could all pass it); a
            // creation over the limit is undone.
            if (!(await claimOrganizationSlot(db, org.id, user.id))) {
              await db.delete(schema.organizations).where(eq(schema.organizations.id, org.id));
              throw new APIError("FORBIDDEN", {
                code: "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS",
                message: `You can create up to ${MAX_ORGANIZATIONS_PER_USER} organizations.`,
              });
            }
            await ensureEveryoneGroup(db, org.id, null);
          },
          // Joining an organization puts the person in Everyone. Only these two paths
          // add members: accepting an invitation, and the server-only addMember API
          // (createOrganization also fires afterAddMember, before Everyone exists, which
          // is a no-op). joinEveryoneGroup skips a person an admin took out of Everyone.
          // #375: both paths refuse a join that would pass the organization's member limit,
          // before the member is written; and again after, under a lock, for joins at the
          // same moment (member-limit.ts). The person accepting is not an owner of it.
          beforeAcceptInvitation: async ({ organization: org }) => {
            await refuseAtMemberLimit(db, memberLimit, org.id, "other");
          },
          beforeAddMember: async ({ organization: org }) => {
            await refuseAtMemberLimit(db, memberLimit, org.id, "other");
          },
          afterAcceptInvitation: async ({ member, invitation, user }) => {
            const refusedAt = await keepWithinMemberLimit(db, memberLimit, member);
            if (refusedAt !== null) {
              await reopenInvitation(db, {
                invitationId: invitation.id,
                organizationId: member.organizationId,
                userId: user.id,
              });
              throw memberLimitReached(refusedAt, "other");
            }
            await joinEveryoneGroup(db, member);
          },
          afterAddMember: async ({ member }) => {
            const refusedAt = await keepWithinMemberLimit(db, memberLimit, member);
            if (refusedAt !== null) throw memberLimitReached(refusedAt, "other");
            await joinEveryoneGroup(db, member);
          },
          // Group membership is polymorphic; drop a departed member's group rows here.
          // Leaving (POST /organization/leave) fires no organization hook; see hooks.after.
          afterRemoveMember: async ({ member }) => {
            await removeFromAllGroups(db, member);
          },
        },
      }),
      jwt({
        disableSettingJwtHeader: true,
        jwt: { issuer: config.auth.issuer },
        jwks: {
          keyPairConfig: { alg: "EdDSA", crv: "Ed25519" },
          // Security review I2: a new signing key every 90 days. The old one stays published
          // (and accepted by @shoko/auth/verify) for the 30-day grace period, far longer
          // than an access token lives (1 hour). See kb/security-review.md.
          rotationInterval: JWT_KEY_ROTATION_S,
          gracePeriod: JWT_KEY_GRACE_S,
        },
      }),
      mcp({
        resource: config.mcp.resource,
        loginPage: "/sign-in",
        consentPage: "/consent",
        scopes: [...OAUTH_SCOPES],
        accessTokenExpiresIn: 60 * 60,
        refreshTokenExpiresIn: 30 * 24 * 60 * 60,
        // DCR is the fallback for clients without CIMD (Cursor). CIMD is primary. Which
        // return addresses DCR accepts: registration-redirects.ts, checked in hooks.before.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
        // One connection maps to one organization: the user's active org at consent.
        postLogin: {
          page: "/consent",
          // The consent page, before Better Auth looks for a consent already given, unless
          // the person approved the client (D17, client-approval.ts): allowed in this one
          // of their organizations (#99: a client allowed in two is never connected to
          // whichever one the session happens to hold) AND at this return address under
          // the client's current registration (#145). The page names the organization and
          // the address; its Allow is let through. A client with no consent at all gets the
          // same page by this route. With `prompt=none` Better Auth answers
          // `interaction_required`, which the after-hook rule for `/oauth2/authorize` puts
          // on Shoko's error page, since the person has not approved the client (#113).
          shouldRedirect: async ({ user, session }) => {
            const organizationId = session.activeOrganizationId as string | null | undefined;
            // No organization: consentReferenceId refuses the request, as before.
            if (!organizationId) return false;
            return !(await authorizationApproved(user.id, organizationId));
          },
          consentReferenceId: ({ session }) => {
            const orgId = session.activeOrganizationId as string | null | undefined;
            if (!orgId) throw new APIError("FORBIDDEN", { message: "No active organization" });
            // Compared against the same session row the connection is about to be bound to,
            // so nothing can change between the check and the grant. (Outside Allow, where this
            // also runs, to find a consent already given, no organization is named.)
            const shown = currentRequestState()?.consentOrganizationShown;
            if (shown && shown !== orgId) throw consentOrganizationChanged();
            return orgId;
          },
        },
        customAccessTokenClaims: ({ referenceId, scopes }) =>
          referenceId && scopes.includes(LIBRARIES_READ_SCOPE) ? { org: referenceId } : {},
      }),
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
        // N11: redirects go back to the client_id's origin (loopback and private-use
        // schemes excepted), so the publisher shown on the consent page is where the code goes.
        originBoundFields: CIMD_ORIGIN_BOUND_FIELDS,
      }),
      shokoEndpoints,
      ...(nextjs ? [nextCookies()] : []),
    ],
  });

  // Every request, and every server-side call of an email-sending endpoint, gets its own
  // email state (email-delivery.ts). The router and auth.api reach the same endpoints by
  // different wrappers, so both are covered.
  const handler = auth.handler;
  // F1: sign-up answers take at least `signUpMinimumMs`, whatever the address's state. Keyed
  // on the request having reached the sign-up endpoint (hooks.before marks it), not on the
  // URL's spelling.
  const signUpMinimumMs = options.signUpMinimumMs ?? (config.isProduction ? SIGN_UP_MINIMUM_MS : 0);
  // Issue #62: in the local stack and in tests the Google provider talks to the fake Google.
  const ready = config.google?.fakeUrl ? pointGoogleAtFake(auth, config.google) : Promise.resolve();
  // Awaited by every request; a failure answers there rather than as an unhandled rejection.
  ready.catch(() => undefined);
  auth.handler = (request: Request) =>
    withNewEmailState(async () => {
      await ready;
      const started = Date.now();
      const response = await handler(request);
      const wait = started + signUpMinimumMs - Date.now();
      if (currentRequestState()?.signUpAttempt && wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      return response;
    });
  const api = auth.api as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of EMAIL_API_METHODS) {
    const endpoint = api[name];
    if (typeof endpoint !== "function") throw new Error(`Better Auth has no api.${name}`);
    api[name] = Object.assign(
      (...args: unknown[]) => withEmailState(() => endpoint(...args)),
      endpoint,
    );
  }

  // The member limit this instance enforces, for screens that say it before anyone tries
  // (the Members page): the same function, so they can never disagree.
  return Object.assign(auth, { memberLimit });
}

/**
 * The instance web builds once (`apps/web/lib/auth.ts`, `getAuth`), with the plan's member
 * limit: web is where `@shoko/auth` and `@shoko/billing` meet (#375).
 */
export type Auth = ReturnType<typeof createAuth>;
