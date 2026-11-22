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
