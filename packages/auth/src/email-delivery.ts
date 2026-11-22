import { AsyncLocalStorage } from "node:async_hooks";
import { APIError } from "better-auth/api";
import type { Logger } from "@shoko/config/logger";
import type { Database } from "@shoko/db";
import { consumeCounter, peekCounter } from "@shoko/db/counters";
import { EmailSendError, type EmailMessage } from "./email";

/**
 * What happens when an email Better Auth asked for does not go out (Gap C).
 *
 * Better Auth sends most emails through `runInBackgroundOrAwait`, which catches and logs a
 * failure and lets the endpoint answer 200 ("check your email" for an email that never
 * left). So a failed send is remembered for the request (AsyncLocalStorage, entered by
 * `withEmailState` around the handler and the email-sending API calls), and `hooks.after`
 * turns the answer into a 503 with `EMAIL_NOT_SENT_MESSAGE`.
 *
 * Existence oracle. Sign-up sends an email for a new and for a known address alike, so a
 * failure looks the same for both. A reset (or a public resend of the verification link)
 * sends only for a known address, so a failure there would tell an unknown address from a
 * known one while email is down. To close that, a failure that means nobody gets email
 * (`EmailSendError.outage`, or anything unexpected) opens a 60-second outage window shared
 * by every instance (a Postgres counter): while it is open, every email-sending request
 * answers the same 503 before looking anything up. An attacker who cannot make Resend fail
 * learns at most the one address whose send opened the window, and only while Resend is
 * actually down. A refusal of one message (Resend 400/422) does not open the window, so a
 * single bad address cannot stop email for everyone.
 */

export const EMAIL_NOT_SENT = "EMAIL_NOT_SENT";
export const EMAIL_NOT_SENT_MESSAGE = "We could not send the email. Try again in a minute.";

/** How long one outage blocks every email-sending request. */
export const EMAIL_OUTAGE_WINDOW_MS = 60_000;
const OUTAGE_KEY = "email-outage";

/** Better Auth paths that send an email. */
export const EMAIL_PATHS = new Set([
  "/sign-up/email",
  "/request-password-reset",
  "/send-verification-email",
  "/organization/invite-member",
]);

/** The Better Auth API methods behind EMAIL_PATHS (server code calls these directly). */
export const EMAIL_API_METHODS = [
  "signUpEmail",
  "requestPasswordReset",
  "sendVerificationEmail",
  "createInvitation",
  "resetPassword",
] as const;

export type EmailKind = "verification" | "existing-account" | "password-reset" | "invitation";

interface RequestState {
  emailFailed: boolean;
  /** Set by a password reset that disconnected OAuth clients (see server.ts). */
  agentsDisconnected: boolean;
}

const requestState = new AsyncLocalStorage<RequestState>();

/** Run `fn` with its own email state, unless it already runs inside one. */
export function withEmailState<T>(fn: () => T): T {
  if (requestState.getStore()) return fn();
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

/** Whether a recent failure means no email can go out (see the header). */
export async function inEmailOutage(db: Database): Promise<boolean> {
  const { count } = await peekCounter(db, OUTAGE_KEY, EMAIL_OUTAGE_WINDOW_MS);
  return count > 0;
}

async function recordOutage(db: Database) {
  await consumeCounter(db, {
    key: OUTAGE_KEY,
    windowMs: EMAIL_OUTAGE_WINDOW_MS,
    max: Number.MAX_SAFE_INTEGER,
  });
}

/**
 * Wrap a sender for Better Auth. A failure is logged without the address, subject or body,
 * marks the request, opens the outage window when it is one, and is rethrown as the
 * user-facing EMAIL_NOT_SENT error (which Better Auth either returns or swallows; the after
 * hook covers the second case).
 */
export function createDelivery(options: {
  db: Database;
  logger: Logger;
  send: (message: EmailMessage) => Promise<void>;
}) {
  const { db, logger, send } = options;
  return async function deliver(kind: EmailKind, message: EmailMessage): Promise<void> {
    try {
      await send(message);
    } catch (error) {
      const known = error instanceof EmailSendError;
      const outage = known ? error.outage : true;
      // Only fields Shoko controls: an unknown error's message could quote the address.
      logger.error("email not sent", {
        kind,
        outage,
        status: known ? error.status : undefined,
        reason: known ? error.message : error instanceof Error ? error.name : typeof error,
      });
      const state = requestState.getStore();
      if (state) state.emailFailed = true;
      if (outage) {
        await recordOutage(db).catch((recordError: unknown) =>
          logger.error("could not record the email outage", { error: recordError }),
        );
      }
      throw emailNotSent();
    }
  };
}
