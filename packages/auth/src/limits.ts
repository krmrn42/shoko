import type { Database } from "@shoko/db";
import { consumeCounter } from "@shoko/db/counters";

/**
 * Abuse limits around accounts (security review H2), counted in Postgres so every instance
 * shares them (@shoko/db/counters).
 */

const HOUR = 60 * 60_000;

/** Emails Shoko sends unprompted to one address (verification, "you already have an
 * account"): at most this many per hour. */
export const EMAILS_PER_ADDRESS_PER_HOUR = 3;

/** Takes one from the address's hourly email budget; false when it is used up. */
export async function underEmailLimit(db: Database, email: string): Promise<boolean> {
  const { allowed } = await consumeCounter(db, {
    key: `email:${email.trim().toLowerCase()}`,
    windowMs: HOUR,
    max: EMAILS_PER_ADDRESS_PER_HOUR,
  });
  return allowed;
}
