import { BASE_ERROR_CODES, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  getSessionFromCtx,
  sendVerificationEmailFn,
} from "better-auth/api";
import type { BetterAuthPlugin } from "better-auth";
import { jwtVerify } from "jose";
import { JWTExpired } from "jose/errors";
import { jwt, organization } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { setSessionCookie } from "better-auth/cookies";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { CIMD_ORIGIN_BOUND_FIELDS } from "./cimd";
import { ensureEveryoneGroup, joinEveryoneGroup } from "@shoko/access";
import { getConfig, type Config } from "@shoko/config";
import { createLogger, type Logger } from "@shoko/config/logger";
import { authSchema, getDb, schema, type Database } from "@shoko/db";
import { and, eq, isNull } from "drizzle-orm";
import * as z from "zod";
import {
  choosePasswordAndVerify,
  findAccountByEmail,
  forgetResetTokens,
  reclaimNeverVerifiedAccount,
  revokeEverythingFor,
  verifyAfterReset,
  verifyWithProof,
} from "./accounts";
import {
  SIGN_UP_PROOF_MAX_AGE_S,
  newSignUpSecret,
  readCookie,
  signUpProofCookieName,
  storeSignUpProof,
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
} from "./email-delivery";
import { CLIENT_IP_HEADER } from "./client-ip";
import { invitationEmail } from "./invitation-email";
import {
  MAX_ORGANIZATIONS_PER_USER,
  claimOrganizationSlot,
  invitationEmailRefusal,
  organizationsCreatedBy,
  signUpRefusal,
  underResendLimit,
  underResetLimit,
  underSignUpEmailLimit,
} from "./limits";
import { canSendEmail, sendEmail, type EmailMessage } from "./email";
import { createDisconnectToken } from "./reset-disconnect";
import {
  JWT_KEY_GRACE_S,
  JWT_KEY_ROTATION_S,
  LIBRARIES_READ_SCOPE,
  OAUTH_SCOPES,
} from "./constants";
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
 * Better Auth's sign-up body, with the password policy: an attempt that passes this is one
 * Better Auth goes on to answer with a created (or "already exists") account, so it may be
 * counted (N6) and may replace a never-verified account (N1). Same zod as Better Auth.
 */
const signUpAttempt = z.object({
  name: z.string(),
  email: z.email(),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  image: z.string().optional(),
  callbackURL: z.string().optional(),
  rememberMe: z.boolean().optional(),
});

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
}

/**
 * The Better Auth instance (D10). Lives in apps/web: sign-in, organizations, and the
 * OAuth 2.1 authorization server for MCP clients. apps/mcp does NOT construct this; it
 * verifies tokens with `@shoko/auth/verify` straight from the database.
 */
export function createAuth(options: CreateAuthOptions = {}) {
  const { config = getConfig(), db = getDb(), nextjs = true, logger } = options;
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
  async function beforeSignUp(ctx: {
    body?: unknown;
    headers?: Headers;
    context: { password: { hash: (password: string) => Promise<string> } };
  }) {
    const parsed = signUpAttempt.safeParse(ctx.body);
    if (!parsed.success) return;
    const email = parsed.data.email.toLowerCase();
    const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
    const existing = await findAccountByEmail(db, email);
    const reclaims = existing !== null && !existing.emailVerified;
    const refusal = await signUpRefusal(db, {
      ip,
      createsAccount: existing === null || reclaims,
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
    const state = currentRequestState();
    const secret = newSignUpSecret();
    const emailAllowed = await underSignUpEmailLimit(db, email, ip);
    if (state) {
      state.signUpEmailAllowed = emailAllowed;
      state.signUpSecret = secret;
    }
    // R1: a never-verified account is re-claimed, always: same ids, new password and name,
    // this browser's proof. Every link already in the inbox keeps working (it asks whoever
    // opens it elsewhere to choose a password). Better Auth answers it as an existing
    // address, so the create hook never sees this sign-up's source: the re-claim writes it
    // (checked the same way; a sign-up without one clears the earlier one, since nothing
    // of the replaced sign-up is kept).
    if (reclaims) {
      const passwordHash = await ctx.context.password.hash(parsed.data.password);
      const userId = await reclaimNeverVerifiedAccount(db, {
        email,
        name: parsed.data.name,
        passwordHash,
        secret,
        signupSource: parseSignupSource((ctx.body as { signupSource?: unknown }).signupSource),
      });
      if (userId && state) state.reclaimedUserId = userId;
    }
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
    if (typeof email !== "string" || typeof password !== "string") return;
    if (!z.email().safeParse(email).success) return;
    if (password.length > MAX_PASSWORD_LENGTH) return;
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
      .where(eq(schema.users.email, email.toLowerCase()))
      .limit(1);
    if (!row || row.verified) return;
    if (row.hash) await ctx.context.password.verify({ hash: row.hash, password });
    throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);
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
  const shokoEndpoints = {
    id: "shoko-verification",
    endpoints: { choosePasswordWithLink: choosePassword },
  } satisfies BetterAuthPlugin;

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
        authLogger[level](message, error ? { error } : {});
      },
    },
    database: drizzleAdapter(db, { provider: "pg", schema: authSchema, usePlural: true }),
    // The JWT plugin's GET /token would hand out session JWTs; MCP access tokens come
    // only from /oauth2/token.
    disabledPaths: ["/token"],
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
        const state = currentRequestState();
        if (state?.signUpEmailAllowed === false) return;
        // R1: a re-claimed never-verified account gets a verification link (hooks.after),
        // not the "you already have an account" notice.
        if (state?.reclaimedUserId === user.id) return;
        await deliver("existing-account", {
          to: user.email,
          subject: "Someone tried to create a Shoko account with your email",
          text: `Someone tried to create a Shoko account with this email address, which already has one.\n\nIf it was you, sign in at ${webUrl}/sign-in. If you forgot your password, reset it from there.\nIf it was not you, you can ignore this email.`,
        });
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
              await deliver("password-reset", {
                to: user.email,
                subject: "Reset your Shoko password",
                text: `Open this link to choose a new password for Shoko:\n\n${link}\n\nThe link works for 1 hour, once. If you did not ask for it, ignore this email; your password stays as it is.`,
              });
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
          const check = state?.resetPasswordCheck;
          const outcome = await verifyAfterReset(db, {
            userId: user.id,
            email: user.email,
            stillOurs: (hash) => (check ? check(hash) : Promise.resolve(false)),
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
        // F1: a sign-up over its address's email budget sends nothing (it still replaced a
        // never-verified account). Resends have their own budget (hooks.before).
        if (currentRequestState()?.signUpEmailAllowed === false) return;
        await deliver("verification", {
          to: user.email,
          subject: "Verify your email for Shoko",
          text: `Open this link to verify your email address and sign in to Shoko:\n\n${url}\n\nThe link works for 24 hours. If you did not create a Shoko account, ignore this email.`,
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
          before: async (user) => ({
            data: {
              ...user,
              signupSource: parseSignupSource((user as { signupSource?: unknown }).signupSource),
            },
          }),
          // After-hooks run once the sign-up transaction has committed, after the first
          // session row exists. Create the personal organization, then make it active on
          // the sessions created so far.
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
            return { data: { ...session, activeOrganizationId: orgId } };
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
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
        // Research 1.4 / risk 4: without `resource`, the provider issues an opaque token
        // that the MCP server cannot verify. Refuse up front with RFC 8707 invalid_target.
        if (ctx.path === "/oauth2/authorize") {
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
        }
        // H2: the verification email can be asked for by anyone for any address; limit
        // how often one address receives it.
        // F1: its own budget, so resends cannot spend what the owner's sign-up needs; and a
        // resent link is harmless: only the browser that signed up verifies with its password.
        if (ctx.path === "/send-verification-email") {
          const email = (ctx.body as { email?: unknown } | undefined)?.email;
          const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
          if (typeof email === "string" && !(await underResendLimit(db, email, ip))) {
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
          const email = (ctx.body as { email?: unknown } | undefined)?.email;
          const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
          if (typeof email === "string" && !(await underResetLimit(db, email, ip))) {
            throw new APIError("TOO_MANY_REQUESTS", {
              code: "TOO_MANY_EMAILS",
              message: "Too many requests for this address. Try again in an hour.",
            });
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        // Gap C: Better Auth swallows most send failures and answers 200; answer the retry
        // message instead. The same answer for every address (see email-delivery.ts).
        if (EMAIL_PATHS.has(ctx.path) && currentRequestState()?.emailFailed) throw emailNotSent();
        // F1: every accepted sign-up hands the browser a secret, also for an address with a
        // verified account (stored nowhere then), so the answer is the same for every address.
        // Only the account this sign-up created or re-claimed gets it bound (sign-up-proof.ts;
        // a re-claim bound it under the address lock already, R4).
        if (ctx.path === "/sign-up/email" && !(ctx.context.returned instanceof Error)) {
          const state = currentRequestState();
          const secret = state?.signUpSecret ?? newSignUpSecret();
          if (state?.createdUserId) {
            await storeSignUpProof(db, { userId: state.createdUserId, secret });
          }
          // R1: Better Auth answered the re-claimed address as an existing one, which sends no
          // link; send the verification link here (within the sign-up email budget).
          if (state?.reclaimedUserId) {
            const user = await ctx.context.internalAdapter.findUserById(state.reclaimedUserId);
            if (user) await sendVerificationEmailFn(ctx, user);
          }
          ctx.setCookie(proofCookie, secret, {
            httpOnly: true,
            secure: webUrl.startsWith("https://"),
            sameSite: "lax",
            path: "/",
            maxAge: SIGN_UP_PROOF_MAX_AGE_S,
          });
        }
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
          afterAcceptInvitation: async ({ member }) => {
            await joinEveryoneGroup(db, member);
          },
          afterAddMember: async ({ member }) => {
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
        // DCR is the fallback for clients without CIMD (Cursor). CIMD is primary.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
        // One connection maps to one organization: the user's active org at consent.
        postLogin: {
          page: "/consent",
          shouldRedirect: () => false,
          consentReferenceId: ({ session }) => {
            const orgId = session.activeOrganizationId as string | null | undefined;
            if (!orgId) throw new APIError("FORBIDDEN", { message: "No active organization" });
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
  auth.handler = (request: Request) =>
    withEmailState(async () => {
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

  return auth;
}

export type Auth = ReturnType<typeof createAuth>;

let shared: Auth | undefined;

export function getAuth(): Auth {
  shared ??= createAuth();
  return shared;
}
