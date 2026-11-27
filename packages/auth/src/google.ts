import { randomUUID } from "node:crypto";
import { getOAuthState } from "better-auth/api";
import { validateAuthorizationCode } from "better-auth/oauth2";
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { consumeCounter, peekCounter, refundCounter } from "@shoko/db/counters";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import {
  claimUnverifiedAccountForGoogle,
  detachMovedGoogleIdentity,
  findAccountByEmail,
  GoogleIdentityBusyError,
  isTransactionConflict,
} from "./accounts";
import { AGENTS_PATH, CONNECTED_CLIENTS_PATH, SIGN_IN_METHODS_PATH } from "./constants";
import { neutralizeUntrustedName } from "./invitation-email";
import {
  GOOGLE_IDENTITIES_ADDED_PER_HOUR,
  MAX_GOOGLE_IDENTITIES,
  googleIdentityRemoved,
  linkedGoogleIdentities,
} from "./identities";
import type { EmailMessage } from "./email";
import { addressKey } from "./address";
import { currentRequestState } from "./email-delivery";
import {
  REJECTED_ADDRESSES_PER_NETWORK_PER_HOUR,
  TOO_MANY_SIGNUPS_FROM_NETWORK,
  refundAll,
  rejectedAddressesFrom,
  signUpRefusal,
  type CounterLedger,
} from "./limits";
import { parseSignupSource } from "./signup-source";
import { cleanProviderImage, cleanProviderName } from "./text";

/**
 * Sign in and sign up with Google (issue #62, D26), through Better Auth's Google provider.
 *
 * Google proves the address, so there is no verification email and no password. Everything
 * else an email sign-up goes through still applies, at the one gate Better Auth calls before
 * it creates a user, links an account or signs a returning one in (`user.validateUserInfo`,
 * `admitIdentity` here). Its rules, in order:
 *
 * 1. Only Google, and only identities that came through the redirect to Google.
 * 2. `email_verified` must be true.
 * 3. The address must be one Shoko serves (`addressKey`: ASCII, at most 254 characters).
 * 4. Google must be AUTHORITATIVE for the address (`googleIsAuthoritative`): a Gmail address,
 *    or a Google Workspace account (the ID token's `hd` claim). For any other address
 *    `email_verified` only says Google checked it when the Google account was made; the
 *    mailbox may have changed hands since, so such an identity opens, creates and replaces
 *    nothing, and the person is told to use email and a password.
 * 5. A Google account opens the Shoko account of the address it holds NOW. Linked to an
 *    account whose address it no longer has, it is refused there; if a verified account
 *    exists at its present address, that one opens and the stale link is removed from the
 *    old one, which is told (`detachMovedGoogleIdentity`). An account can have SEVERAL
 *    Google identities (issue #87): a further one that is authoritative for its address is
 *    linked next to the others, nothing is taken away, and the address gets an email that
 *    says where to review them. One its owner removed in Settings (identities.ts) is
 *    refused until the owner allows it again.
 * 6. A new account, or a first link, is one at a time per address (a double submit is told
 *    to try again, and counts once). Email sign-up takes part in this rule too, so two
 *    creators of one address never both insert.
 * 7. A new account takes a sign-up slot of its network and of the global brake, like an
 *    email sign-up (limits.ts). Returning sign-ins take none.
 *
 * An existing account with the same VERIFIED address gets the Google account linked and is
 * the one that opens. An account nobody verified is only a claim on the address
 * (accounts.ts), possibly someone else's with a password of their choosing; Better Auth
 * refuses to link into it. So, before Better Auth looks the address up, an identity that
 * passes rules 2 to 4 and 7 takes the claim over in one transaction
 * (`claimUnverifiedAccountForGoogle`): nothing of the claim goes unless the Google account
 * is linked in the same commit, and a refusal leaves the claim exactly as it was.
 *
 * Shoko keeps nothing of Google's but the account id, name, address and picture URL: no
 * token is written on any path (server.ts, `databaseHooks.account`), and the endpoints that
 * would return one are switched off.
 *
 * What is Better Auth's and what is Shoko's (issue #87: "why not simply enable Better Auth's
 * account linking?"). It IS enabled, and it is what links: `handleOAuthUserInfo` finds the
 * user by the provider's address and inserts the account row (`account.accountLinking`,
 * `enabled: true`, `allowDifferentEmails: false`), for a first identity and for a further one
 * alike. What Shoko does not take from it:
 *
 * - `trustedProviders`. Read in better-auth 1.7.27, `oauth2/link-account.mjs`: the link is
 *   refused only when `!isTrustedProvider && !userInfo.emailVerified`, so a trusted provider
 *   links on an address it has NOT verified. Google stays untrusted, and `email_verified` is
 *   not enough either (rule 4), so every link passes this gate first (`validateUserInfo`,
 *   action `link-account`), which Better Auth calls before it writes.
 * - `/link-social`. It links to whoever holds the session and goes through the paths that
 *   write the provider's tokens and accept client-chosen scopes (review 1 of PR #64); signing
 *   in with the identity already links it, so there is nothing it adds.
 * - `/unlink-account`. Its only proof is a session at most a day old (`freshSessionMiddleware`),
 *   it removes the password credential as readily as a Google row, and it forgets the
 *   identity, which would be linked again at its next sign-in. Removal is Shoko's own
 *   endpoint (server.ts, identities.ts).
 */

export const GOOGLE_PROVIDER_ID = "google";

/** The scopes Shoko asks Google for (Better Auth's defaults for the provider; no others). */
export const GOOGLE_SCOPES = ["openid", "email", "profile"] as const;

/** Error codes of a refused Google sign-in, as they arrive on the sign-in page (`?error=`). */
export const GOOGLE_SIGN_IN_ERRORS = {
  emailNotVerified: "google_email_not_verified",
  addressRefused: "google_address_refused",
  notAuthoritative: "google_not_authoritative",
  inProgress: "google_sign_in_in_progress",
  addressChanged: "google_address_changed",
  identityRemoved: "google_identity_removed",
  tooManyIdentities: "google_too_many_accounts",
  tooManyAdded: "google_too_many_added",
  tooManySignUps: "too_many_signups",
  providerNotAllowed: "provider_not_allowed",
} as const;

/** The claims of Google's ID token that Shoko reads. */
export interface GoogleProfile {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
  name?: unknown;
  picture?: unknown;
}

/** What the gate is told (Better Auth's `validateUserInfo` data, the part Shoko reads). */
export interface IdentityToAdmit {
  /** `id` is the Shoko account's, when Better Auth has found one (link, returning sign-in). */
  user: { id?: string | null; email?: string | null; emailVerified?: boolean | null };
  source: {
    action: "create-user" | "link-account" | "sign-in";
    method: string;
    oauth?: { providerId: string; profile?: Record<string, unknown> } | undefined;
  };
}

export type Refusal = { error: string; errorDescription: string };

/** The emails about an account's Google identities. */
export type GoogleIdentityNotice =
  | "google-identity-added"
  | "google-identity-removed"
  | "google-identity-allowed"
  | "google-identity-many"
  | "google-identity-moved";

export interface GoogleSignInOptions {
  db: Database;
  logger: Logger;
  /** Shoko's public web URL (links in the notice below). */
  webUrl?: string;
  /** Sends a notice about the account's Google identity; never throws. */
  notify?: (
    kind: GoogleIdentityNotice,
    message: EmailMessage,
    always?: boolean,
  ) => Promise<unknown>;
}

/**
 * Whether Google is authoritative for the address of this ID token, by Google's own rule
 * (https://developers.google.com/identity/gsi/web/guides/verify-google-id-token, read
 * 2026-11-26): the address "has a @gmail.com suffix", or "email_verified is true and hd is
 * set" (a Google Workspace account). Otherwise "Google is not authoritative and password or
 * other challenge methods are recommended", because "ownership of the third party email
 * account may have since changed". `hd` is read from the ID token only; the request
 * parameter of the same name is a hint anyone can send. `@googlemail.com` is not on Google's
 * page, so it is not treated as Gmail here.
 */
export function googleIsAuthoritative(profile: GoogleProfile): boolean {
  if (profile.email_verified !== true || typeof profile.email !== "string") return false;
  if (profile.email.toLowerCase().endsWith("@gmail.com")) return true;
  return typeof profile.hd === "string" && profile.hd.trim().length > 0;
}

/** How long one new account or first link holds its address (released when its request ends). */
const IN_FLIGHT_MS = 15_000;

/** Rules 2 to 4: what the identity itself must satisfy, whatever is done with it. */
function identityRefusal(profile: GoogleProfile, parsedVerified: unknown): Refusal | undefined {
  if (parsedVerified !== true || profile.email_verified !== true) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.emailNotVerified,
      errorDescription: "Google has not verified this email address.",
    };
  }
  if (addressKey(profile.email) === null) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.addressRefused,
      errorDescription: "Shoko cannot use this email address.",
    };
  }
  if (!googleIsAuthoritative(profile)) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.notAuthoritative,
      errorDescription: "Google does not say that it manages this email address.",
    };
  }
  return undefined;
}

/** Rule 7: a sign-up slot for a new account, or the refusal. */
async function signUpSlotRefusal(
  { db, logger }: GoogleSignInOptions,
  ip: string | null,
  ledger?: CounterLedger,
): Promise<Refusal | undefined> {
  const tooMany = (errorDescription: string) => ({
    error: GOOGLE_SIGN_IN_ERRORS.tooManySignUps,
    errorDescription,
  });
  if (ip && (await rejectedAddressesFrom(db, ip)) >= REJECTED_ADDRESSES_PER_NETWORK_PER_HOUR) {
    return tooMany(TOO_MANY_SIGNUPS_FROM_NETWORK);
  }
  const refusal = await signUpRefusal(db, {
    ip,
    createsAccount: true,
    ledger,
    onBrake: ({ perHour }) =>
      logger.error("sign-up brake on: global sign-ups over the hourly limit", {
        alert: "signup-brake",
        perHour,
      }),
  });
  return refusal ? tooMany(refusal) : undefined;
}

/**
 * The gate. Returns a refusal, or nothing to admit. `ip` is the client address (it counts
 * sign-ups). Identities that did not come from a provider are not its business: email
 * sign-up has its own gate (server.ts, `beforeSignUp`).
 */
export async function admitIdentity(
  options: GoogleSignInOptions,
  { user, source }: IdentityToAdmit,
  ip: string | null,
): Promise<Refusal | undefined> {
  if (source.method === "email-password") {
    // Email sign-up has its own gate for everything else (server.ts, `beforeSignUp`). Here
    // only rule 6: Better Auth refuses the sign-up as it does for an address that already
    // has an account, so the browser gets the same "check your email" answer.
    if (source.action !== "create-user") return undefined;
    const address = addressKey(user.email);
    return address
      ? holdAddressForCreation(options, address, { error: "address_in_use", errorDescription: "" })
      : undefined;
  }
  const profile = source.oauth?.profile as GoogleProfile | undefined;
  if (source.method !== "oauth" || source.oauth?.providerId !== GOOGLE_PROVIDER_ID || !profile) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.providerNotAllowed,
      errorDescription: "This way of signing in is not available.",
    };
  }
  const refused = identityRefusal(profile, user.emailVerified);
  if (refused) return refused;
  // What was decided before Better Auth looked the address up (`claimForGoogle`) holds:
  // limits reached, a sign-up being written, an identity the account's owner removed, or a
  // conflict while settling which account the identity belongs to (fifth review, N1).
  // Setting it aside there is not enough, because Better Auth carries on to link or sign
  // in; here it is refused, whatever the action.
  const state = currentRequestState();
  const decided = state?.googleRefusal;
  if (decided) return { error: decided, errorDescription: "" };
  if (source.action === "sign-in") {
    // Rule 5. Google keys an account by its id, which outlives the address; Shoko's account
    // belongs to an address. A Google account that has moved to another address no longer
    // proves anything about this one.
    const [account] = user.id
      ? await options.db
          .select({ email: schema.users.email })
          .from(schema.users)
          .where(eq(schema.users.id, user.id))
          .limit(1)
      : [];
    return account?.email === addressKey(profile.email)
      ? undefined
      : {
          error: GOOGLE_SIGN_IN_ERRORS.addressChanged,
          errorDescription: "This Google account's address is not this Shoko account's address.",
        };
  }
  // Rule 6.
  const busy = {
    error: GOOGLE_SIGN_IN_ERRORS.inProgress,
    errorDescription: "Sign-in with Google is already in progress for this address.",
  };
  const address = addressKey(profile.email)!;
  if (source.action === "link-account") {
    const held = await holdAddress(options, address, busy);
    if (held) return held;
    // With the address held (one link at a time): an account holds at most
    // MAX_GOOGLE_IDENTITIES, and accepts at most GOOGLE_IDENTITIES_ADDED_PER_HOUR new
    // links an hour (fifth review of PR #97). So what its address is always emailed about,
    // additions and removals, is bounded by construction.
    if (user.id && typeof profile.sub === "string") {
      const refusal = await tooManyIdentities(options, user.id, profile.sub, true);
      if (refusal) return refusal;
    }
    // The link Better Auth writes next adds a way into an existing account: its address is
    // told once the row is there (server.ts, `databaseHooks.account.create.after`).
    if (state) state.googleLinking = true;
    return undefined;
  }
  return (await holdAddressForCreation(options, address, busy)) ?? signUpSlotRefusal(options, ip);
}

/**
 * Whether the account can take one more Google identity: the refusal, or nothing. `count`
 * also takes a place in the hour's additions (only the gate does that, once the address is
 * held; the look before anything is moved does not).
 */
async function tooManyIdentities(
  { db }: GoogleSignInOptions,
  userId: string,
  googleAccountId: string,
  count: boolean,
): Promise<Refusal | undefined> {
  const has = await linkedGoogleIdentities(db, { userId, googleAccountId });
  if (has.linked) return undefined;
  if (has.count >= MAX_GOOGLE_IDENTITIES) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.tooManyIdentities,
      errorDescription: "This Shoko account has as many Google accounts as it can hold.",
    };
  }
  // The hour's additions: only looked at before anything is moved, taken by the gate.
  const hour = { key: `identity-links:${userId}`, windowMs: 60 * 60_000 };
  const room = count
    ? (await consumeCounter(db, { ...hour, max: GOOGLE_IDENTITIES_ADDED_PER_HOUR })).allowed
    : (await peekCounter(db, hour.key, hour.windowMs)).count < GOOGLE_IDENTITIES_ADDED_PER_HOUR;
  return room
    ? undefined
    : {
        error: GOOGLE_SIGN_IN_ERRORS.tooManyAdded,
        errorDescription: "Too many Google accounts were added to this Shoko account this hour.",
      };
}

/**
 * Rule 6: one request at a time creates an account for, or first links, an address. The
 * holder is recorded on the request and gives the address back when it has answered
 * (`releaseAddressInFlight`); a counter with a short life, so a crashed request cannot hold
 * an address for long. Taken before any sign-up slot, so a refused second request spends
 * nothing.
 */
async function holdAddress(
  { db }: GoogleSignInOptions,
  address: string,
  refusal: Refusal,
): Promise<Refusal | undefined> {
  const key = `address-in-flight:${address}`;
  const held = await consumeCounter(db, { key, windowMs: IN_FLIGHT_MS, max: 1 });
  if (!held.allowed) return refusal;
  const state = currentRequestState();
  if (state) state.addressInFlight = { key, windowMs: IN_FLIGHT_MS, resetAt: held.resetAt };
  return undefined;
}

/**
 * The same for a request about to INSERT the user row, by email sign-up or through Google:
 * every creator holds the address first and then looks once more whether an account
 * appeared since Better Auth looked (third review, R1). Two creators for one address can
 * therefore never both insert, so none fails on the unique address, with the failed
 * statement, the person's name and address, in an error log.
 */
async function holdAddressForCreation(
  options: GoogleSignInOptions,
  address: string,
  refusal: Refusal,
): Promise<Refusal | undefined> {
  const lost =
    (await holdAddress(options, address, refusal)) ??
    ((await findAccountByEmail(options.db, address)) ? refusal : undefined);
  // The caller gives back what this request had already taken (F7): nothing is created.
  const state = currentRequestState();
  if (lost && state) state.addressHoldLost = true;
  return lost;
}

/** Give the address back once the request that held it (rule 6) has answered. */
export async function releaseAddressInFlight(db: Database): Promise<void> {
  const state = currentRequestState();
  const held = state?.addressInFlight;
  if (!state || !held) return;
  state.addressInFlight = undefined;
  await refundCounter(db, held);
}

/**
 * The longest page query carried through the trip to Google, measured as it will stand in
 * the URL the browser is sent back to: percent-encoded, as URLSearchParams writes it (one
 * non-ASCII character becomes up to twelve). 8,192 characters: half of the 16 KiB Node
 * accepts by default for the request line and headers of one request
 * (`--max-http-header-size`), which the browser's next request for that URL has to fit in
 * together with its cookies and other headers. The limit of the platform in front of Node
 * (Cloud Run) was not looked up: if it is lower than Node's, lower this number. An OAuth
 * `state` of 4,000 ASCII characters fits.
 */
export const MAX_RETURN_QUERY = 8_192;

/** Whether a page query is short enough to be put back in a URL (see MAX_RETURN_QUERY). */
export function isAcceptableReturnQuery(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_RETURN_QUERY &&
    new URLSearchParams(value).toString().length <= MAX_RETURN_QUERY
  );
}

/** The page query the button sent along (server.ts stores it in the signed state). */
export async function googleReturnQuery(): Promise<string | null> {
  const state = (await getOAuthState()) as { serverContext?: Record<string, unknown> } | null;
  const query = state?.serverContext?.returnQuery;
  return typeof query === "string" ? query : null;
}

/**
 * The callback's redirect back to the sign-in or sign-up page after a refusal, with the
 * page's own query put back in front of the `error` (N4). `location` is a path on this site
 * already (`errorCallbackURL` passed `sitePath`); the query is parsed and written again
 * by URLSearchParams, parameter by parameter, so nothing in it can change where the redirect
 * goes, and the callback's own parameters win. Any other redirect is returned as it is.
 */
export function withReturnQuery(
  location: string | null,
  baseUrl: string,
  returnQuery: string | null,
): string | null {
  if (!location || !returnQuery) return location;
  const url = new URL(location, baseUrl);
  const own = url.searchParams;
  if (url.origin !== new URL(baseUrl).origin || !own.has("error")) return location;
  if (url.pathname !== "/sign-in" && url.pathname !== "/sign-up") return location;
  const query = new URLSearchParams(returnQuery);
  for (const name of ["error", "error_description", "notice"]) query.delete(name);
  for (const [name, value] of own) query.append(name, value);
  return `${url.pathname}?${query.toString()}`;
}

/** The sign-up source the sign-in page sent along (server.ts stores it, already checked). */
export async function googleSignupSource(): Promise<string | null> {
  const state = (await getOAuthState()) as { serverContext?: Record<string, unknown> } | null;
  return parseSignupSource(state?.serverContext?.signupSource);
}

/** The name of a Google profile as Shoko stores it; the address's local part when it has none. */
function googleName(profile: GoogleProfile): string {
  const local = typeof profile.email === "string" ? profile.email.split("@")[0] : "";
  return cleanProviderName(profile.name) ?? cleanProviderName(local) ?? "";
}

/**
 * Before Better Auth looks up the address of a Google profile: if the address has an
 * account nobody verified, decide first, then take it over atomically (see the header).
 *
 * - An identity the gate would refuse (rules 2 to 4) touches nothing; Better Auth refuses
 *   the link and the callback reports the gate's reason (`refusal` on the request).
 * - Over the sign-up limits: the same, and the claim stays.
 * - A claim that holds data stays; the slot is given back; Better Auth answers
 *   `account_not_linked` ("use Forgot password").
 */
export async function claimForGoogle(
  options: GoogleSignInOptions,
  profile: GoogleProfile,
): Promise<void> {
  const state = currentRequestState();
  const refuse = (refusal: Refusal) => {
    if (state) state.googleRefusal = refusal.error;
  };
  const identity = identityRefusal(profile, profile.email_verified);
  const email = addressKey(profile.email);
  if (identity || !email) {
    // Whether or not an account exists, so the answer says nothing about that.
    if (identity) refuse(identity);
    return;
  }
  const existing = await findAccountByEmail(options.db, email);
  if (!existing || typeof profile.sub !== "string" || !profile.sub) return;
  if (existing.emailVerified) {
    // Decided before anything is moved: an identity this account's owner removed.
    if (
      await googleIdentityRemoved(options.db, { userId: existing.id, googleAccountId: profile.sub })
    ) {
      return refuse({ error: GOOGLE_SIGN_IN_ERRORS.identityRemoved, errorDescription: "" });
    }
    // ...or an account that is full, or has taken its additions of the hour: nothing is
    // moved, and nobody emailed, for a link that will be refused.
    const full = await tooManyIdentities(options, existing.id, profile.sub, false);
    if (full) return refuse(full);
    // Rule 5: this identity belongs with the account of the address it holds now.
    let movedFrom: string | null;
    try {
      movedFrom = await detachMovedGoogleIdentity(options.db, {
        email,
        googleAccountId: profile.sub,
      });
    } catch (error) {
      // Two requests settling the same identities at once: one of them yields (F5).
      if (!(error instanceof GoogleIdentityBusyError) && !isTransactionConflict(error)) throw error;
      return refuse({ error: GOOGLE_SIGN_IN_ERRORS.inProgress, errorDescription: "" });
    }
    if (movedFrom) {
      options.logger.info("google sign-in moved its identity to the account of its address");
      if (state) state.googleMoved = true;
      // Settings shows its notice from this record, not from anything in the URL.
      await consumeCounter(options.db, {
        key: movedNoticeKey(existing.id),
        windowMs: MOVED_NOTICE_MS,
        max: Number.MAX_SAFE_INTEGER,
      });
      await options.notify?.(
        "google-identity-moved",
        googleIdentityMovedEmail(movedFrom, options.webUrl ?? ""),
      );
    }
    return;
  }
  const ledger: CounterLedger = [];
  const limited = await signUpSlotRefusal(options, state?.clientIp ?? null, ledger);
  if (limited) return refuse(limited);
  let outcome: Awaited<ReturnType<typeof claimUnverifiedAccountForGoogle>> | "failed" = "failed";
  try {
    outcome = await claimUnverifiedAccountForGoogle(options.db, {
      email,
      googleAccountId: profile.sub,
      name: googleName(profile),
      image: cleanProviderImage(profile.picture),
      signupSource: await googleSignupSource(),
      newAccountId: randomUUID(),
    });
  } catch (error) {
    // Postgres gave up on this transaction so that another could finish (sixth review, L1):
    // nothing was taken over, and the person is told to press once more, as for a conflict
    // while settling. Anything else is a fault and stays one.
    if (!isTransactionConflict(error) && !(error instanceof GoogleIdentityBusyError)) throw error;
    refuse({ error: GOOGLE_SIGN_IN_ERRORS.inProgress, errorDescription: "" });
    return;
  } finally {
    // Only a claim that became an account keeps the slot.
    if (outcome !== "claimed") await refundAll(options.db, ledger);
  }
  // A sign-up for this address is being written this moment: nothing was taken over, and the
  // person is told to try again (by then it is a claim like any other).
  if (outcome === "being-created") {
    refuse({ error: GOOGLE_SIGN_IN_ERRORS.inProgress, errorDescription: "" });
  }
  options.logger.info("google sign-in met a never-verified account at its address", { outcome });
}

/** Where a person writes when something is wrong with their account (the public pages' address). */
export const SUPPORT_ADDRESS = "support@stillshoko.com";

/**
 * "The Google account "Ada"", or "A Google account" when Shoko has no name for it. The name
 * is text its holder chose at Google, in an email from Shoko's domain: it goes through the
 * rule the invitation email has for such text (invitation-email.ts): nothing invisible or
 * direction-changing, no line break, quotes that cannot close the quotation, nothing a
 * mail client would turn into a link or an address, 60 characters. Settings shows the
 * stored name as it is, as plain text.
 */
const namedAccount = (name: string) =>
  name ? `The Google account "${neutralizeUntrustedName(name)}"` : "A Google account";

/** Where the ways into an account are reviewed; each address on a line of its own. */
function whereToReview(webUrl: string): string[] {
  return [
    `Settings, under Account, lists every way to sign in ("Ways to sign in") and how many other browsers are signed in. There you can remove a Google account you do not recognise and sign out everywhere else:\n\n${webUrl}${SIGN_IN_METHODS_PATH}`,
    `API keys and connected AI clients are separate from signing in: the ones set up earlier still work, whoever set them up, and nothing here revokes them. Review them, and remove any you do not recognise, here.\n\nAgents and their API keys: ${webUrl}${AGENTS_PATH}\nConnected clients: ${webUrl}${CONNECTED_CLIENTS_PATH}`,
  ];
}

/**
 * What the address is told when a Google identity is linked to its existing Shoko account
 * (issue #87): the first one of an account that had a password only, or a further one.
 * `name` is the one thing quoted from Google's profile, cleaned (text.ts): it says WHICH
 * Google account, so two additions do not read alike.
 */
export function googleIdentityAddedEmail(to: string, webUrl: string, name = ""): EmailMessage {
  return {
    to,
    subject: "A Google account was added to your Shoko account",
    text: [
      `${namedAccount(name)} just signed in to your Shoko account. Google says this email address is that Google account's, so it is now one of the ways to sign in.`,
      "Nothing was removed or changed: the account's password, any Google account added earlier, the browsers that are signed in, API keys and connected AI clients are as they were.",
      ...whereToReview(webUrl),
      "If the account has a password that you did not choose (someone had this address before you), replace it too: Forgot password on the sign-in page sends a link to this address, and choosing a new password signs out every browser.",
      `If this was you, there is nothing to do. If it was not, remove the Google account in Settings and write to ${SUPPORT_ADDRESS}.`,
    ].join("\n\n"),
  };
}

/** What the address is told when a Google identity is removed from its account in Settings. */
export function googleIdentityRemovedEmail(to: string, webUrl: string, name = ""): EmailMessage {
  return {
    to,
    subject: "A Google account was removed from your Shoko account",
    text: [
      `${namedAccount(name)} was just removed from the ways to sign in to your Shoko account. It can no longer open the account, and every other browser was signed out. It stays listed in Settings as removed, where it can be allowed again.`,
      "Nothing else changed: the account's password and its other Google accounts work as before.",
      ...whereToReview(webUrl),
      `If this was you, there is nothing to do. If it was not, choose a new password (Forgot password on the sign-in page), review the list in Settings, and write to ${SUPPORT_ADDRESS}.`,
    ].join("\n\n"),
  };
}

/** What the address is told when a removed Google identity is allowed again in Settings. */
export function googleIdentityAllowedEmail(to: string, webUrl: string, name = ""): EmailMessage {
  return {
    to,
    subject: "A removed Google account may sign in to your Shoko account again",
    text: [
      `${namedAccount(name)}, which had been removed from the ways to sign in to your Shoko account, was just allowed again. It is not signed in yet: the next time it signs in, and if Google still says this email address is that Google account's, it is added back, and we email you then.`,
      "Nothing else changed.",
      ...whereToReview(webUrl),
      `If this was you, there is nothing to do. If it was not, choose a new password (Forgot password on the sign-in page, which signs out every browser), remove the Google account again in Settings when it appears, and write to ${SUPPORT_ADDRESS}.`,
    ].join("\n\n"),
  };
}

/**
 * The last of the notices that fold in an hour (REPEAT_NOTICES_PER_HOUR, server.ts): the
 * notice that reached the bound, whole, so the change that triggered it is named, under a
 * subject and a first paragraph that say what happens next. Only true things: which
 * changes are no longer emailed one by one this hour, and which always are.
 */
export function googleIdentityManyChangesEmail(notice: EmailMessage, webUrl: string): EmailMessage {
  return {
    to: notice.to,
    subject: "Many changes to the ways to sign in to your Shoko account",
    text: [
      "The ways to sign in to your Shoko account were changed many times in the last hour. The latest change is described below. For the rest of this hour, a Google account that is allowed again, or that moved to another Shoko account, is NOT emailed each time, so that these emails cannot be used to flood your inbox. A Google account that is removed, and one that is added, are still emailed, every time.",
      `What is there now is listed in Settings, under Account:\n\n${webUrl}${SIGN_IN_METHODS_PATH}`,
      "The latest change:",
      notice.text,
    ].join("\n\n"),
  };
}

/** How long Settings says that the Google account just moved here from another account. */
export const MOVED_NOTICE_MS = 10 * 60_000;
const movedNoticeKey = (userId: string) => `google-moved-notice:${userId}`;

/** Whether a Google sign-in moved its identity to this account in the last few minutes. */
export async function googleMovedRecently(db: Database, userId: string): Promise<boolean> {
  return (await peekCounter(db, movedNoticeKey(userId), MOVED_NOTICE_MS)).count > 0;
}

/** What an account's address is told when the Google account that opened it moved elsewhere. */
export function googleIdentityMovedEmail(to: string, webUrl: string): EmailMessage {
  return {
    to,
    subject: "Continue with Google no longer opens your Shoko account for this address",
    text: [
      "A Google account that was used to sign in to the Shoko account for this email address now has a different email address. A Shoko account belongs to its address, so that Google account now opens the Shoko account of its new address, and no longer this one.",
      "Nothing else about this account changed: its password, any other Google account that signs in to it, its organizations, libraries, API keys and connected clients are as they were.",
      `To sign in to this account, use this email address and its password, or another Google account that holds this address. If it has no password, choose one at ${webUrl}/forgot-password: we send a link to this address.`,
      `If you did not expect this, write to ${SUPPORT_ADDRESS}.`,
    ].join("\n\n"),
  };
}

/**
 * Better Auth refuses to link a Google account into an existing account before it asks the
 * gate, with `account_not_linked`. When Shoko already knows why this identity is refused
 * (`claimForGoogle`), the person is told that reason: given the callback's redirect, returns
 * the one to send instead, or null to leave it.
 */
export function refusalRedirect(location: string | null, baseUrl: string): string | null {
  const refusal = currentRequestState()?.googleRefusal;
  if (!refusal || !location) return null;
  const url = new URL(location, baseUrl);
  if (url.searchParams.get("error") !== "account_not_linked") return null;
  url.searchParams.set("error", refusal);
  return url.toString();
}

/** What a client may send to `POST /sign-in/social`; anything else is refused (server.ts). */
export const SIGN_IN_SOCIAL_FIELDS: ReadonlySet<string> = new Set([
  "provider",
  "callbackURL",
  "errorCallbackURL",
  // Shoko's sign-up source (`ref`), checked and carried in the signed state.
  "signupSource",
  // The query of the page the button is on, put back behind the return path on a refusal.
  "returnQuery",
  // The MCP authorization this sign-in continues (@better-auth/oauth-provider; signed).
  "oauth_query",
]);

/** Better Auth's `socialProviders` entry for Google, or none when it is not configured. */
export function googleProviderConfig(config: Config, options: GoogleSignInOptions) {
  if (!config.google) return {};
  return {
    google: {
      clientId: config.google.clientId,
      clientSecret: config.google.clientSecret,
      // Always show Google's account chooser: the person picks which address becomes (or
      // opens) their Shoko account, also on a shared computer.
      prompt: "select_account" as const,
      // Only openid, email and profile; never scopes granted to this client earlier.
      includeGrantedScopes: false,
      // The redirect is the only way in: no Google ID token posted by a client.
      disableIdTokenSignIn: true,
      // Runs on every callback, before Better Auth looks the address up. Maps nothing.
      // It also makes the name and picture Google asserts storable (text.ts): Better Auth
      // would write them as they come.
      mapProfileToUser: async (profile: GoogleProfile) => {
        // Which identity this sign-in is, for the session it starts (server.ts).
        const state = currentRequestState();
        if (state && typeof profile.sub === "string" && profile.sub) {
          state.googleIdentity = { googleAccountId: profile.sub, name: googleName(profile) };
        }
        await claimForGoogle(options, profile);
        return {
          name: googleName(profile),
          image: cleanProviderImage(profile.picture) ?? undefined,
        };
      },
    },
  };
}

interface MutableProvider {
  id: string;
  options?: unknown;
  createAuthorizationURL: (data: never) => Promise<URL> | URL;
  validateAuthorizationCode: (data: {
    code: string;
    codeVerifier?: string;
    redirectURI: string;
  }) => Promise<unknown>;
}

/**
 * Point the Google provider at the fake Google (`FAKE_GOOGLE_URL`: the local stack and
 * tests; configuration refuses it in production). Better Auth's provider has Google's two
 * endpoints built in, so they are replaced on the provider object: the same authorization
 * request, sent to the fake's host, and the same code exchange against the fake's token
 * endpoint. Everything after that (the callback, the gate, linking, the session) is the
 * code production runs.
 */
export async function pointGoogleAtFake(
  auth: { $context: Promise<{ socialProviders: unknown[] }> },
  google: NonNullable<Config["google"]>,
): Promise<void> {
  if (!google.fakeUrl) return;
  const base = google.fakeUrl.replace(/\/+$/, "");
  const context = await auth.$context;
  const provider = (context.socialProviders as MutableProvider[]).find(
    (p) => p.id === GOOGLE_PROVIDER_ID,
  );
  if (!provider) throw new Error("The Google provider is not configured");
  const authorizationUrl = provider.createAuthorizationURL.bind(provider);
  provider.createAuthorizationURL = async (data) => {
    const real = await authorizationUrl(data);
    const fake = new URL(`${base}${real.pathname}`);
    fake.search = real.search;
    return fake;
  };
  provider.validateAuthorizationCode = ({ code, codeVerifier, redirectURI }) =>
    validateAuthorizationCode({
      code,
      codeVerifier,
      redirectURI,
      options: { clientId: google.clientId, clientSecret: google.clientSecret },
      tokenEndpoint: `${base}/token`,
    });
}
