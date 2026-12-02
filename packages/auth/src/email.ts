import type { Config } from "@shoko/config";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /**
   * For a caller that may send this message again after a send whose outcome it cannot
   * know (no answer: Resend may have taken it). Resend sends at most one email per key for
   * 24 hours, and answers a repeat with the same text as it answered the first; a repeat
   * with another text is refused with 409 `invalid_idempotent_request`. Up to 256
   * characters; it should name no person, since it is sent to Resend as a header.
   */
  idempotencyKey?: string;
}

/** Resend's 409 answers about an idempotency key, the only answer body passed on. */
export type EmailSendErrorCode = "invalid_idempotent_request" | "concurrent_idempotent_requests";
const KEY_CODES: readonly string[] = [
  "invalid_idempotent_request",
  "concurrent_idempotent_requests",
];

/**
 * An email that did not go out. The message never names the recipient.
 * `outage` is true when the failure may concern every email and may pass (Resend
 * unreachable, failing, rate limiting or refusing the key, or no key at all): such sends are
 * retried, and repeated ones declare an outage (email-delivery.ts). It is false when Resend
 * refused only this message (400/422: e.g. an address it will not deliver to).
 */
export class EmailSendError extends Error {
  readonly status: number | undefined;
  readonly outage: boolean;
  /** The provider's Retry-After, when it sent one. */
  readonly retryAfterMs: number | undefined;
  /** For a 409 about the message's idempotency key, which of Resend's two it was. */
  readonly code: EmailSendErrorCode | undefined;
  constructor(
    message: string,
    options: {
      status?: number;
      outage: boolean;
      retryAfterMs?: number;
      code?: EmailSendErrorCode;
    },
  ) {
    super(message);
    this.name = "EmailSendError";
    this.status = options.status;
    this.outage = options.outage;
    this.retryAfterMs = options.retryAfterMs;
    this.code = options.code;
  }
}

/** Retry-After in seconds (Resend's form) as milliseconds, or undefined. */
function retryAfterMs(header: string | null): number | undefined {
  const seconds = header === null ? NaN : Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

/** How long one call to Resend may take before it counts as failed. */
const RESEND_TIMEOUT_MS = 10_000;

/**
 * Whether an email can be sent or, locally, logged. `config.emailConsoleFallback` (no
 * RESEND_API_KEY, and not production or a loopback WEB_PUBLIC_URL) is decided by
 * @shoko/config.
 */
export function canSendEmail(config: Config): boolean {
  return Boolean(config.email) || config.emailConsoleFallback;
}

/**
 * D20: Resend behind one function, with a console fallback for local development.
 *
 * With the console fallback the whole message, links included, is logged: that is how a
 * developer (and scripts/e2e-local.sh) reads verification and invitation links. Otherwise,
 * without RESEND_API_KEY (production refuses to start that way), nothing of the message is
 * logged (security review H2/I7) and the send fails, so people are told nothing was sent.
 *
 * Throws `EmailSendError` when email is not configured, or Resend cannot be reached or
 * refuses the email. The error never names the recipient.
 */
export async function sendEmail(config: Config, message: EmailMessage): Promise<void> {
  if (!config.email) {
    if (config.emailConsoleFallback) {
      console.info(JSON.stringify({ level: "info", msg: "email (console fallback)", ...message }));
      return;
    }
    throw new EmailSendError("email is not configured", { outage: true });
  }
  let res: Response;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.email.resendApiKey}`,
        "Content-Type": "application/json",
        ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: config.email.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
  } catch {
    // Network failure or timeout. The cause is dropped: it adds nothing actionable.
    throw new EmailSendError("Could not reach Resend", { outage: true });
  }
  if (!res.ok) {
    // The response body can quote the recipient; keep it out of errors and logs. Of a 409,
    // only the error's name is read, and passed on only when it is one of the two about the
    // idempotency key.
    const code = res.status === 409 ? await keyCode(res) : undefined;
    await res.body?.cancel().catch(() => undefined);
    throw new EmailSendError(`Resend rejected the email (${res.status})`, {
      status: res.status,
      outage: res.status !== 400 && res.status !== 422 && res.status !== 409,
      retryAfterMs: retryAfterMs(res.headers.get("retry-after")),
      ...(code ? { code } : {}),
    });
  }
}

async function keyCode(res: Response): Promise<EmailSendErrorCode | undefined> {
  try {
    const name = ((await res.json()) as { name?: unknown }).name;
    return typeof name === "string" && KEY_CODES.includes(name)
      ? (name as EmailSendErrorCode)
      : undefined;
  } catch {
    return undefined;
  }
}
