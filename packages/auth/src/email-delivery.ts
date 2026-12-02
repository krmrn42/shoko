import { AsyncLocalStorage } from "node:async_hooks";
import { APIError } from "better-auth/api";
import type { Logger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { consumeCounter, peekCounter } from "@shoko/db/counters";
import { EmailSendError, type EmailMessage } from "./email";
import type { CounterLedger } from "./limits";

/**
 * What happens when an email does not go out (Gap C), and how email capacity is shared
 * (second security review, N5).
 *
 * Better Auth sends most emails through `runInBackgroundOrAwait`, which catches and logs a
 * failure and lets the endpoint answer 200 ("check your email" for an email that never
 * left). So a failed send is remembered for the request (AsyncLocalStorage, entered by
 * `withEmailState` around the handler and the email-sending API calls), and `hooks.after`
 * turns the answer into a 503 with `EMAIL_NOT_SENT_MESSAGE`.
 *
 * Two kinds of email, accounted separately:
 *
 * - Account emails (verification, "you already have an account", password reset) are what
 *   people need to get in. A send that fails for a reason that may pass (the provider's 429,
 *   a 5xx, a network error) is retried twice with a short backoff (honouring Retry-After up
 *   to 2 s). Only when account emails themselves keep failing (`AUTH_FAILURES_FOR_OUTAGE`
 *   within a minute, after their retries) is the provider declared down.
 * - Invitations are sent on behalf of a tenant. They never retry, never fail the request and
 *   never count towards an outage: a refusal or a 429 means the inviter is told to share the
 *   link (which the dashboard always shows), and a 429 also pauses that organization's
 *   invitation emails for a minute (backpressure on the sender, not on everyone). Their
 *   volume is capped in limits.ts, globally too, so they cannot use up the provider's rate
 *   that account emails need.
 *
 * Existence oracle. Sign-up sends an email for a new and for a known address alike, so a
 * failure looks the same for both. A reset (or a public resend of the verification link)
 * sends only for a known address, so a failure there would tell an unknown address from a
 * known one while email is down. To close that, once the provider is declared down an
 * outage window of 60 seconds opens, shared by every instance (a Postgres counter): while it
 * is open, every account-email request answers the same 503 before looking anything up. An
 * attacker who cannot make the provider fail learns at most the few addresses whose sends
 * failed before the window opened, and only while the provider is actually failing. A
 * refusal of one message (Resend 400/422) is neither retried nor counted, so a single bad
 * address cannot stop email for everyone.
 */

export const EMAIL_NOT_SENT = "EMAIL_NOT_SENT";
export const EMAIL_NOT_SENT_MESSAGE = "We could not send the email. Try again in a minute.";

/** How long one outage blocks every account-email request. */
export const EMAIL_OUTAGE_WINDOW_MS = 60_000;
const OUTAGE_KEY = "email-outage";

/** Account-email failures (each after its retries) within a minute that declare an outage. */
export const AUTH_FAILURES_FOR_OUTAGE = 5;
const AUTH_FAILURES_KEY = "email-auth-failures";
const AUTH_FAILURES_WINDOW_MS = 60_000;

/** Retries of an account email after the first attempt, and their backoff. */
export const AUTH_EMAIL_RETRIES = 2;
const BACKOFF_MS = [300, 900];
const MAX_RETRY_AFTER_MS = 2_000;

/** After a provider 429 on an invitation, that organization's invitations wait this long. */
export const INVITATION_BACKOFF_MS = 60_000;
export const invitationBackoffKey = (organizationId: string) =>
  `invitation-backoff:${organizationId}`;

/** Better Auth paths that send an account email (the outage window applies to these). */
export const EMAIL_PATHS = new Set([
  "/sign-up/email",
  "/request-password-reset",
  "/send-verification-email",
]);

/** The Better Auth API methods that send email (server code calls these directly). */
export const EMAIL_API_METHODS = [
  "signUpEmail",
  "requestPasswordReset",
  "sendVerificationEmail",
  "createInvitation",
  "resetPassword",
] as const;

export type EmailKind =
  | "verification"
  | "existing-account"
  | "password-reset"
  | "google-identity-added"
  | "google-identity-removed"
  | "google-identity-allowed"
  | "google-identity-many"
  | "google-identity-moved";

/**
 * What became of an invitation's email: sent; over a limit in limits.ts (recipient, sender,
 * organization or everyone); or refused or failed by the provider.
 */
export type InvitationEmailOutcome = "sent" | "limited" | "failed";

interface RequestState {
  emailFailed: boolean;
  /**
   * The organization the consent page was showing when Allow was pressed (server.ts,
   * "The organization the page showed"). Unset on every other request.
   */
  consentOrganizationShown?: string;
  /**
   * The client an authorization request is for, or null when the request names none or
   * names two (server.ts, "Which organization a client connects to"). Unset until the
   * authorization endpoint is reached.
   */
  authorizeClientId?: string | null;
  /**
   * The redirect URI an authorization request names, or null when it names none or two
   * (consent-return-address.ts, issue #145). Unset until the authorization endpoint is reached.
   */
  authorizeRedirectUri?: string | null;
  /** Set by a password reset that disconnected OAuth clients (see server.ts). */
  agentsDisconnected: boolean;
  /** Set by sendInvitationEmail. */
  invitationEmail?: InvitationEmailOutcome;
  /** Set by a successful password reset (server.ts hands its page a disconnect token). */
  resetUserId?: string;
  /** Set by a password reset that verified the address: the person is signed in (F1). */
  resetVerified?: boolean;
  /**
   * A sign-up's decision on its email budget (F1): false when the address's sign-up
   * budget is spent, so neither the verification link nor the "already have an account"
   * notice is sent. Unset outside sign-up.
   */
  signUpEmailAllowed?: boolean;
  /** The user a sign-up created (Better Auth's database hook). */
  createdUserId?: string;
  /** A sign-up for a never-verified address: re-claimed once Better Auth accepts it (R1). */
  pendingReclaim?: {
    userId: string;
    name: string;
    password: string;
    signupSource: string | null;
  };
  /** The sign-up's address, as `addressKey` gives it. */
  signUpEmail?: string;
  /** Counters this request took (limits.ts); given back if the request is refused. */
  ledger?: CounterLedger;
  /** The endpoint whose before-hook took them (only its after-hook refunds, review 6). */
  ledgerPath?: string;
  /** An account email was refused by the provider for good (400/422), not an outage. */
  emailRejected?: boolean;
  /** The secret the sign-up hands its browser (and binds to the account). */
  signUpSecret?: string;
  /** The request reached the sign-up endpoint (its answer gets the timing floor). */
  signUpAttempt?: boolean;
  /** The client address of a provider callback (google.ts counts sign-ups with it). */
  clientIp?: string | null;
  /** Why Shoko refuses this Google identity, known before Better Auth answers (google.ts). */
  googleRefusal?: string;
  /** This request lost the address to another creator (google.ts, rule 6): refund it. */
  addressHoldLost?: boolean;
  /** This Google sign-in moved its identity from another account (google.ts, rule 5). */
  googleMoved?: boolean;
  /** The Google identity of this callback, as its ID token gave it (google.ts). */
  googleIdentity?: { googleAccountId: string; name: string };
  /** The gate admitted this identity to be linked to an existing account (google.ts). */
  googleLinking?: boolean;
  /**
   * The link or the session this Google sign-in made was undone under the address lock: the
   * identity had been removed meanwhile (identities.ts, review of PR #97, L1).
   */
  googleSignInUndone?: boolean;
  /** The address this Google callback holds while it creates or links (google.ts, rule 6). */
  addressInFlight?: { key: string; windowMs: number; resetAt: Date };
  /** For a reset: whether a password hash is the one this reset sets (R4). */
  resetPasswordCheck?: (hash: string) => Promise<boolean>;
}

const requestState = new AsyncLocalStorage<RequestState>();

/** Run `fn` with its own email state, unless it already runs inside one. */
export function withEmailState<T>(fn: () => T): T {
  if (requestState.getStore()) return fn();
  return requestState.run({ emailFailed: false, agentsDisconnected: false }, fn);
}

/**
 * Run `fn` with a new email state, even inside another one: each HTTP request handled by
 * `auth.handler` is its own request (review 5: a request started while another was in
 * flight, in the same async context, must not share its sign-up secret or re-claim).
 */
export function withNewEmailState<T>(fn: () => T): T {
  return requestState.run({ emailFailed: false, agentsDisconnected: false }, fn);
}

export function currentRequestState(): RequestState | undefined {
  return requestState.getStore();
}

export function emailNotSent(): APIError {
  return new APIError("SERVICE_UNAVAILABLE", {
    code: EMAIL_NOT_SENT,
    message: EMAIL_NOT_SENT_MESSAGE,
  });
}

/** Whether the provider was declared down within the last minute (see the header). */
export async function inEmailOutage(db: Database): Promise<boolean> {
  const { count } = await peekCounter(db, OUTAGE_KEY, EMAIL_OUTAGE_WINDOW_MS);
  return count > 0;
}

const unlimited = (key: string, windowMs: number) => ({
  key,
  windowMs,
  max: Number.MAX_SAFE_INTEGER,
});

/** Count one failed account email; declares the outage once they keep failing. */
async function recordAuthFailure(db: Database): Promise<boolean> {
  const { count } = await consumeCounter(db, unlimited(AUTH_FAILURES_KEY, AUTH_FAILURES_WINDOW_MS));
  if (count < AUTH_FAILURES_FOR_OUTAGE) return false;
  await consumeCounter(db, unlimited(OUTAGE_KEY, EMAIL_OUTAGE_WINDOW_MS));
  return true;
}

/** A failure that may pass: the provider's 429, 5xx, a network error, anything unexpected. */
const retryable = (error: unknown) => !(error instanceof EmailSendError) || error.outage;

function failureFields(error: unknown) {
  const known = error instanceof EmailSendError;
  // Only fields Shoko controls: an unknown error's message could quote the address.
  return {
    status: known ? error.status : undefined,
    reason: known ? error.message : error instanceof Error ? error.name : typeof error,
  };
}

export interface DeliveryOptions {
  db: Database;
  logger: Logger;
  send: (message: EmailMessage) => Promise<void>;
  /** Waits between retries (tests pass a fake). */
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Wrap a sender for Better Auth's account emails. Retries what may pass; a final failure is
 * logged without the address, subject or body, marks the request, counts towards an outage,
 * and is rethrown as the user-facing EMAIL_NOT_SENT error (which Better Auth either returns
 * or swallows; the after hook covers the second case).
 */
export function createDelivery(options: DeliveryOptions) {
  const { db, logger, send } = options;
  const sleep = options.sleep ?? realSleep;
  return async function deliver(kind: EmailKind, message: EmailMessage): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await send(message);
        return;
      } catch (error) {
        if (attempt < AUTH_EMAIL_RETRIES && retryable(error)) {
          const retryAfter = error instanceof EmailSendError ? error.retryAfterMs : undefined;
          await sleep(Math.min(retryAfter ?? BACKOFF_MS[attempt]!, MAX_RETRY_AFTER_MS));
          continue;
        }
        // A notice about an account's Google identities (review of PR #97, N1) is not an
        // email anyone needs to get in: it retries like one, but its failure neither marks
        // the request nor counts towards the outage that makes sign-up and reset answer
        // 503 for everyone. It is logged, and the caller carries on.
        if (kind.startsWith("google-identity-")) {
          logger.error("email not sent", {
            kind,
            // The truth about the failure; what differs is that it is not counted.
            outage: retryable(error),
            countedTowardsOutage: false,
            declaredOutage: false,
            attempts: attempt + 1,
            ...failureFields(error),
          });
          throw emailNotSent();
        }
        const outage = retryable(error);
        const state = requestState.getStore();
        if (state) {
          state.emailFailed = true;
          if (!outage) state.emailRejected = true;
        }
        const declared = outage
          ? await recordAuthFailure(db).catch((recordError: unknown) => {
              logger.error("could not record the email failure", { error: recordError });
              return false;
            })
          : false;
        logger.error("email not sent", {
          kind,
          outage,
          declaredOutage: declared,
          attempts: attempt + 1,
          ...failureFields(error),
        });
        throw emailNotSent();
      }
    }
  };
}

/**
 * Wrap a sender for invitations: one attempt, never throws. A provider 429 pauses the
 * organization's invitation emails for INVITATION_BACKOFF_MS (limits.ts checks it).
 */
export function createInvitationDelivery(options: DeliveryOptions) {
  const { db, logger, send } = options;
  return async function deliverInvitation(
    message: EmailMessage,
    organizationId: string,
  ): Promise<InvitationEmailOutcome> {
    try {
      await send(message);
      return "sent";
    } catch (error) {
      const throttled = error instanceof EmailSendError && error.status === 429;
      if (throttled) {
        await consumeCounter(
          db,
          unlimited(invitationBackoffKey(organizationId), INVITATION_BACKOFF_MS),
        ).catch((recordError: unknown) =>
          logger.error("could not record the invitation backoff", { error: recordError }),
        );
      }
      logger.warn("invitation email not sent", { throttled, ...failureFields(error) });
      return "failed";
    }
  };
}
