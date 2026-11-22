import { and, asc, eq, ne } from "drizzle-orm";
import {
  FREE_TIER,
  freePoolLibraries,
  PRICE_CENTS_PER_GB_MONTH,
  type SyncFrequency,
} from "@shoko/billing";
import { schema, type Database } from "@shoko/db";

const GB = 1024 ** 3;

/**
 * What an organization may store, resolved once per slice (D5, D6). Free: 100 MB, three
 * libraries, daily sync. Paid: unlimited storage unless the customer set a monthly spend
 * ceiling, which is turned into a byte allowance for this library at its frequency.
 */
export interface OrgLimits {
  plan: "free" | "paid";
  /** Max total stored bytes for the organization if this library grows, or null. */
  maxOrgBytes: number | null;
  /** Stored bytes of the organization's other libraries. */
  otherLibrariesBytes: number;
  /**
   * User-facing message for a sync that left `notAdded` new or grown documents out because
   * of `maxOrgBytes` (the library ends `limit_reached`).
   */
  capMessage: (notAdded: number) => string;
  /** Null when this library may sync; otherwise why not. */
  blocked: string | null;
}

const notAdded = (n: number) => `${n} new or grown document${n === 1 ? "" : "s"}`;
const STILL_APPLIED =
  "Everything already indexed stays searchable, and deletions and changes that fit are still applied.";

export async function isPaid(db: Database, organizationId: string): Promise<boolean> {
  const [sub] = await db
    .select({ plan: schema.subscriptions.plan, state: schema.subscriptions.state })
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, organizationId));
  return sub?.plan === "paid" && (sub.state === "active" || sub.state === "past_due");
}

/** D6: free organizations sync daily whatever the library says. */
export function effectiveFrequency(paid: boolean, frequency: SyncFrequency): SyncFrequency {
  return paid ? frequency : "daily";
}

export async function loadLimits(
  db: Database,
  organizationId: string,
  libraryId: string,
): Promise<OrgLimits> {
  const [sub] = await db
    .select({
      plan: schema.subscriptions.plan,
      state: schema.subscriptions.state,
      ceiling: schema.subscriptions.spendCeilingCents,
    })
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, organizationId));
  const paid = sub?.plan === "paid" && (sub.state === "active" || sub.state === "past_due");

  const libs = await db
    .select({
      id: schema.libraries.id,
      storedBytes: schema.libraries.storedBytes,
      syncFrequency: schema.libraries.syncFrequency,
    })
    .from(schema.libraries)
    .where(
      and(
        eq(schema.libraries.organizationId, organizationId),
        ne(schema.libraries.status, "deleting"),
      ),
    )
    .orderBy(asc(schema.libraries.createdAt), asc(schema.libraries.id));
  const others = libs.filter((l) => l.id !== libraryId);
  const otherLibrariesBytes = others.reduce((s, l) => s + l.storedBytes, 0);

  if (!paid) {
    // Security review H2: the free allowance is shared by every free organization the same
    // person created, so position and bytes are counted across that pool.
    const pool = await freePoolLibraries(db, organizationId);
    const position = pool.findIndex((l) => l.id === libraryId);
    const poolOthersBytes = pool
      .filter((l) => l.id !== libraryId)
      .reduce((s, l) => s + l.storedBytes, 0);
    const shared = new Set(pool.map((l) => l.organizationId)).size > 1;
    const blocked =
      position >= FREE_TIER.maxLibraries
        ? `The free plan includes ${FREE_TIER.maxLibraries} libraries${shared ? " across the free organizations created by the same person" : ""}, and this is library number ${position + 1}. Upgrade, or delete a library, to sync it.`
        : null;
    return {
      plan: "free",
      maxOrgBytes: FREE_TIER.maxStoredBytes,
      otherLibrariesBytes: poolOthersBytes,
      capMessage: (n) =>
        `The free plan's ${FREE_TIER.maxStoredBytes / 1024 / 1024} MB of indexed text is full ${shared ? "across the free organizations created by the same person" : "for your organization"}, so this sync did not add ${notAdded(n)}. ${STILL_APPLIED} To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams, or upgrade to a paid plan. The next sync adds what fits.`,
      blocked,
    };
  }

  if (sub?.ceiling == null) {
    return {
      plan: "paid",
      maxOrgBytes: null,
      otherLibrariesBytes,
      capMessage: () => "",
      blocked: null,
    };
  }
  // Monthly cost so far from the other libraries; the remainder of the ceiling buys bytes
  // for this library at its own price.
  const self = libs.find((l) => l.id === libraryId);
  const otherCents = others.reduce(
    (s, l) => s + (l.storedBytes / GB) * PRICE_CENTS_PER_GB_MONTH[l.syncFrequency],
    0,
  );
  const price = PRICE_CENTS_PER_GB_MONTH[self?.syncFrequency ?? "daily"];
  const ceiling = sub.ceiling;
  const allowance = Math.max(0, ((ceiling - otherCents) / price) * GB);
  return {
    plan: "paid",
    maxOrgBytes: otherLibrariesBytes + Math.floor(allowance),
    otherLibrariesBytes,
    capMessage: (n) =>
      `Adding more to this library would take your organization over its monthly spending limit of $${(ceiling / 100).toFixed(2)}, so this sync did not add ${notAdded(n)}. ${STILL_APPLIED} Raise the limit in Billing, or delete a library or narrow this one, to index the rest. The next sync adds what fits.`,
    blocked: null,
  };
}
