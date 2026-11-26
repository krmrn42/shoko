import { validateAuthorizationCode } from "better-auth/oauth2";
import type { Config } from "@shoko/config";
import type { Logger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { deleteUnverifiedAccount, findAccountByEmail } from "./accounts";
import { addressKey } from "./address";
import { CLIENT_IP_HEADER } from "./client-ip";
import { currentRequestState } from "./email-delivery";
import {
  REJECTED_ADDRESSES_PER_NETWORK_PER_HOUR,
  TOO_MANY_SIGNUPS_FROM_NETWORK,
  rejectedAddressesFrom,
  signUpRefusal,
} from "./limits";

/**
 * Sign in and sign up with Google (issue #62), through Better Auth's Google provider.
 *
 * Google proves the address, so there is no verification email and no password. Everything
 * else an email sign-up goes through still applies, at the one gate Better Auth calls before
 * it creates a user, links an account or signs a returning one in (`user.validateUserInfo`):
 *
 * - `email_verified` must be true, on every sign-in. Google is not a "trusted provider" in
 *   Better Auth's sense (that setting links accounts on an address the provider has NOT
 *   verified); this gate is the first line and Better Auth's own check the second.
 * - The address must be one Shoko serves (`addressKey`: ASCII, at most 254 characters).
 * - A new account takes a sign-up slot of its network and of the global brake, like an
 *   email sign-up (limits.ts). Returning sign-ins take none.
 *
 * An existing account with the same VERIFIED address gets the Google account linked and is
 * the one that opens: Google verified the address and so did Shoko. An account nobody
 * verified is only a claim on the address (accounts.ts), possibly someone else's with a
 * password of their choosing; Better Auth refuses to link into it. So the claim is deleted
 * before Better Auth looks the address up (`replaceUnverifiedClaim`), and the person gets a
 * new account as if the claim had never been made: its password never works again.
 *
 * Shoko keeps nothing of Google's but the account id, name, address and picture URL: the
 * access and ID tokens are dropped before the account row is written (server.ts).
 */

export const GOOGLE_PROVIDER_ID = "google";

/** The scopes Shoko asks Google for (Better Auth's defaults for the provider; no others). */
export const GOOGLE_SCOPES = ["openid", "email", "profile"] as const;

/** Error codes of a refused Google sign-in, as they arrive on the sign-in page (`?error=`). */
export const GOOGLE_SIGN_IN_ERRORS = {
  emailNotVerified: "google_email_not_verified",
  addressRefused: "google_address_refused",
  tooManySignUps: "too_many_signups",
  providerNotAllowed: "provider_not_allowed",
} as const;

/** What the gate is told (Better Auth's `validateUserInfo` data, the part Shoko reads). */
export interface IdentityToAdmit {
  user: { email?: string | null; emailVerified?: boolean | null };
  source: {
    action: "create-user" | "link-account" | "sign-in";
    method: string;
    oauth?: { providerId: string; profile?: Record<string, unknown> } | undefined;
  };
}

export type Refusal = { error: string; errorDescription: string };

export interface GoogleSignInOptions {
  db: Database;
  logger: Logger;
}

/**
 * The gate. Returns a refusal, or nothing to admit. `headers` are the request's (the
 * client address counts sign-ups). Identities that did not come from a provider are not
 * its business: email sign-up has its own gate (server.ts, `beforeSignUp`).
 */
export async function admitIdentity(
  { db, logger }: GoogleSignInOptions,
  { user, source }: IdentityToAdmit,
  headers: Headers | undefined,
): Promise<Refusal | undefined> {
  if (source.method === "email-password") return undefined;
  if (source.method !== "oauth" || source.oauth?.providerId !== GOOGLE_PROVIDER_ID) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.providerNotAllowed,
      errorDescription: "This way of signing in is not available.",
    };
  }
  const claim = source.oauth.profile?.email_verified;
  if (user.emailVerified !== true || (claim !== undefined && claim !== true)) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.emailNotVerified,
      errorDescription: "Google has not verified this email address.",
    };
  }
  if (addressKey(source.oauth.profile?.email ?? user.email) === null) {
    return {
      error: GOOGLE_SIGN_IN_ERRORS.addressRefused,
      errorDescription: "Shoko cannot use this email address.",
    };
  }
  if (source.action !== "create-user") return undefined;
  const ip = headers?.get(CLIENT_IP_HEADER) ?? null;
  const tooMany = { error: GOOGLE_SIGN_IN_ERRORS.tooManySignUps, errorDescription: "" };
  if (ip && (await rejectedAddressesFrom(db, ip)) >= REJECTED_ADDRESSES_PER_NETWORK_PER_HOUR) {
    return { ...tooMany, errorDescription: TOO_MANY_SIGNUPS_FROM_NETWORK };
  }
  const refusal = await signUpRefusal(db, {
    ip,
    createsAccount: true,
    onBrake: ({ perHour }) =>
      logger.error("sign-up brake on: global sign-ups over the hourly limit", {
        alert: "signup-brake",
        perHour,
      }),
  });
  return refusal ? { ...tooMany, errorDescription: refusal } : undefined;
}

/**
 * Before Better Auth looks up the address of a Google profile: delete a never-verified
 * account at that address, if Google verified it. Under the address lock, and only an
 * account that holds nothing (`deleteUnverifiedAccount`); one from before email
 * verification existed that holds a library or another member stays, and Better Auth then
 * refuses the sign-in (`account_not_linked`).
 */
export async function replaceUnverifiedClaim(
  { db, logger }: GoogleSignInOptions,
  profile: { email?: unknown; email_verified?: unknown },
): Promise<void> {
  if (profile.email_verified !== true) return;
  const email = addressKey(profile.email);
  if (!email) return;
  const existing = await findAccountByEmail(db, email);
  if (!existing || existing.emailVerified) return;
  const deleted = await deleteUnverifiedAccount(db, existing.id);
  logger.info("google sign-in met a never-verified account at its address", { deleted });
}

/**
 * Better Auth refuses to link a Google account into an existing account before it asks the
 * gate, with `account_not_linked`, when Google has not verified the address. The person is
 * told the real reason: given the callback's redirect, returns the one to send instead, or
 * null to leave it.
 */
export function unverifiedEmailRedirect(location: string | null, baseUrl: string): string | null {
  if (!currentRequestState()?.googleEmailUnverified || !location) return null;
  const url = new URL(location, baseUrl);
  if (url.searchParams.get("error") !== "account_not_linked") return null;
  url.searchParams.set("error", GOOGLE_SIGN_IN_ERRORS.emailNotVerified);
  return url.toString();
}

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
      // Runs on every callback, before Better Auth looks the address up. Maps nothing.
      mapProfileToUser: async (profile: { email?: unknown; email_verified?: unknown }) => {
        const state = currentRequestState();
        if (state && profile.email_verified !== true) state.googleEmailUnverified = true;
        await replaceUnverifiedClaim(options, profile);
        return {};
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
