import { EmailSendError } from "@shoko/auth/email";
import type { Logger } from "@shoko/config/logger";

/**
 * One owner's spending-limit email for one period: when to send it, under which Resend
 * idempotency key, and what each answer means. D32's invariant, per owner and period:
 *
 *   At most one email is delivered, and one is delivered if Resend is healthy within the
 *   key's life (KEY_REUSE_LIMIT_MS). A new key is used only when every send under the
 *   current key was answered with an error that means "not taken".
 *
 * Resend sends at most one email per key for 24 hours: a repeat with the same text gets the
 * first answer and sends nothing, a repeat with other text gets 409
 * `invalid_idempotent_request`. So a key that may have been taken is kept until it is too
 * old, whatever the later answers; only then does the email end as "may have been sent".
 *
 * Kept apart from the database so `test/budget-alert-sequences.test.ts` can drive it, with
 * the real `sendEmail`, through every sequence of answers.
 */

const MINUTE = 60_000;
/** How long a tick holds an owner's email while it sends it. Far above one send's 10 s. */
export const CLAIM_LEASE_MS = 15 * MINUTE;
/** Resend keeps a key 24 hours; a key first used longer ago than this is not used again. */
export const KEY_REUSE_LIMIT_MS = 23 * 60 * MINUTE;
/** The wait after a refusal (400, 422), doubled with each new key, up to the max. */
export const REFUSAL_BACKOFF_MS = 15 * MINUTE;
export const REFUSAL_BACKOFF_MAX_MS = 60 * MINUTE;

/** The key's part of a `budget_alerts` row. */
export interface AlertKeyState {
  /** The key's number. */
  attempt: number;
  /** When the first send under this key started. */
  keyUsedAt: Date | null;
  /** A send under this key was not answered "not taken": Resend may have it. */
  keyMaybeTaken: boolean;
  /** A send under this key started and its answer was never recorded. */
  sending: boolean;
}

/** What one send's answer means. */
export type SendOutcome =
  /** Resend answered that it took it. */
  | "taken"
  /** No answer (a timeout, a dropped connection, a request that never left), or Resend is
   * still on an earlier send with this key (409 `concurrent_idempotent_requests`). */
  | "maybe-taken"
  /** An HTTP error that means Resend did not take it: 429, 5xx, any other refusal. */
  | "not-taken"
  /** 400 or 422: not taken, and waited for longer, since it may happen every time. */
  | "refused"
  /** 409 `invalid_idempotent_request`: Resend has this key, with other text. */
  | "key-taken";

export function sendOutcome(error: unknown): SendOutcome {
  if (!(error instanceof EmailSendError)) return "maybe-taken";
  if (error.code === "invalid_idempotent_request") return "key-taken";
  if (error.code === "concurrent_idempotent_requests") return "maybe-taken";
  if (error.status === undefined) return "maybe-taken";
  if (error.status === 400 || error.status === 422) return "refused";
  return "not-taken";
}

/** Before a send: the key state to record, or null when the key is too old to use. */
export function startSend(s: AlertKeyState, now: Date): AlertKeyState | null {
  // A send that started and was never answered may have been taken.
  const keyMaybeTaken = s.keyMaybeTaken || s.sending;
  const keyUsedAt = s.keyUsedAt ?? now;
  if (keyMaybeTaken && keyUsedAt.getTime() <= now.getTime() - KEY_REUSE_LIMIT_MS) return null;
  return { attempt: s.attempt, keyUsedAt, keyMaybeTaken, sending: true };
}

export type AfterSend = { done: true } | { done: false; state: AlertKeyState; nextAttemptAt: Date };

/** After a send started with `s`: done, or the key state and when to try again. */
export function afterSend(s: AlertKeyState, outcome: SendOutcome, now: Date): AfterSend {
  switch (outcome) {
    case "taken":
    case "key-taken":
      return { done: true };
    case "maybe-taken":
      return {
        done: false,
        state: { ...s, keyMaybeTaken: true, sending: false },
        nextAttemptAt: now,
      };
    case "not-taken":
    case "refused": {
      const wait =
        outcome === "refused"
          ? Math.min(REFUSAL_BACKOFF_MS * 2 ** s.attempt, REFUSAL_BACKOFF_MAX_MS)
          : 0;
      // A new key only when no send under this one may have been taken (review NEW-3).
      const state = s.keyMaybeTaken
        ? { ...s, sending: false }
        : { attempt: s.attempt + 1, keyUsedAt: null, keyMaybeTaken: false, sending: false };
      return { done: false, state, nextAttemptAt: new Date(now.getTime() + wait) };
    }
  }
}

/**
 * Where one owner's row lives: the database, or a test's memory. One tick at a time holds
 * an owner (review NEW-4): `claim` takes the lease, and `save` writes only while it is
 * still held.
 */
export interface AlertRowStore {
  /**
   * Takes the owner's email if it is due at `at` and not sent: its next attempt moves to
   * `at` + CLAIM_LEASE_MS and the lease is this caller's, so no other tick takes it
   * meanwhile. Its key state, or null.
   */
  claim(at: Date): Promise<AlertKeyState | null>;
  /**
   * Writes the row if this caller still holds the lease; false, writing nothing, if another
   * tick took it over. `keyMaybeTaken` only ever goes from true to false with a new key.
   */
  save(values: Partial<AlertKeyState> & { sentAt?: Date; nextAttemptAt?: Date }): Promise<boolean>;
}

export type OneAlertResult = "not-due" | "sent" | "failed" | "ended";

/**
 * Sends one owner's email if it is due. `send` gets the key's number. "ended" means it
 * stops unsent because Resend may have it under a key too old to use again; no request is
 * made then.
 */
export async function sendOneAlert(input: {
  store: AlertRowStore;
  /** The time now: the lease is measured from the claim, not from the tick's start. */
  clock: () => Date;
  send: (attempt: number) => Promise<void>;
  logger: Logger;
  organizationId: string;
}): Promise<OneAlertResult> {
  const { store, logger, organizationId } = input;
  const now = input.clock();
  const claimed = await store.claim(now);
  if (!claimed) return "not-due";
  const started = startSend(claimed, now);
  if (!started) {
    await store.save({ sentAt: now, sending: false });
    logger.error("budget alert may have been delivered; not sent again this period", {
      organizationId,
      reason: "the idempotency key of an unanswered send is too old to use again",
    });
    return "ended";
  }
  // Recorded before the request, so a worker that stops before the answer leaves the key
  // marked as maybe taken. A tick that lost the lease by now sends nothing.
  if (!(await store.save(started))) return "not-due";
  let outcome: SendOutcome = "taken";
  let error: unknown;
  try {
    await input.send(started.attempt);
  } catch (e) {
    error = e;
    outcome = sendOutcome(e);
  }
  const after = afterSend(started, outcome, now);
  const held = await store.save(
    after.done
      ? { sentAt: now, sending: false }
      : { ...after.state, nextAttemptAt: after.nextAttemptAt },
  );
  if (!held) {
    // Another tick took the owner over during the send; it reads `sending` and keeps the key.
    logger.warn(
      "budget alert: another tick took over during the send; its answer is not recorded",
      {
        organizationId,
      },
    );
  }
  if (outcome === "taken") return "sent";

  // EmailSendError never names the recipient.
  const e = error instanceof EmailSendError ? error : undefined;
  const fields = {
    organizationId,
    ...(e?.status !== undefined ? { status: e.status } : {}),
    error: error instanceof Error ? error.message : "unknown error",
  };
  if (outcome === "key-taken") {
    logger.error("budget alert may have been delivered; not sent again this period", {
      ...fields,
      reason: "Resend already has a message under this idempotency key",
    });
  } else if (outcome === "refused") {
    logger.error("budget alert refused by the email provider", fields);
  } else if (outcome === "maybe-taken") {
    logger.warn("budget alert: no answer from the email provider; tried again next tick", fields);
  } else {
    logger.warn("budget alert not sent; tried again next tick", fields);
  }
  return "failed";
}
