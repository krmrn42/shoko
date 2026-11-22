import { and, eq, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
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

/** Password-reset requests for one address per hour, whether or not it has an account. */
export const RESET_REQUESTS_PER_ADDRESS_PER_HOUR = 3;

/**
 * Takes one from the address's hourly reset budget; false when it is used up. Counted for
 * every request, before Better Auth looks the address up, so the refusal says nothing about
 * whether an account exists. A budget of its own, so sign-up notices sent to an address do
 * not use up its owner's resets.
 */
export async function underResetLimit(db: Database, email: string): Promise<boolean> {
  const { allowed } = await consumeCounter(db, {
    key: `reset-email:${email.trim().toLowerCase()}`,
    windowMs: HOUR,
    max: RESET_REQUESTS_PER_ADDRESS_PER_HOUR,
  });
  return allowed;
}

/** Sign-ups from one client address per hour (L6 decides which address that is). */
export const SIGNUPS_PER_IP_PER_HOUR = 5;
/** Sign-ups from everyone together per hour: a brake on scripted account farms. */
export const SIGNUPS_PER_HOUR = 200;

/**
 * Take a sign-up slot (security review H2): per client address when one is known, and
 * globally. Returns a user-facing refusal, or null when the sign-up may go ahead.
 */
export async function signUpRefusal(db: Database, ip: string | null): Promise<string | null> {
  if (ip) {
    const perIp = await consumeCounter(db, {
      key: `signup-ip:${ip}`,
      windowMs: HOUR,
      max: SIGNUPS_PER_IP_PER_HOUR,
    });
    if (!perIp.allowed) return "Too many accounts were created from your network. Try again later.";
  }
  const global = await consumeCounter(db, {
    key: "signup-global",
    windowMs: HOUR,
    max: SIGNUPS_PER_HOUR,
  });
  return global.allowed
    ? null
    : "Shoko is taking too many sign-ups right now. Try again in an hour.";
}

/** How many organizations one person may create (that are not being deleted). */
export const MAX_ORGANIZATIONS_PER_USER = 3;

/** Organizations `userId` created that still exist and are not being deleted. */
export async function organizationsCreatedBy(db: Database, userId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.organizationStates)
    .where(
      and(
        eq(schema.organizationStates.createdByUserId, userId),
        isNull(schema.organizationStates.deletionRequestedAt),
      ),
    );
  return Number(rows[0]?.n ?? 0);
}
