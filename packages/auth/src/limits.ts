import { and, eq, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";
import {
  consumeCounter,
  peekCounter,
  refundCounter,
  type ConsumeOptions,
} from "@shoko/db/counters";
import { addressKey } from "./address";
import { rateLimitKeyForIp } from "./client-ip";
import { invitationBackoffKey } from "./email-delivery";

/**
 * Abuse limits around accounts (security reviews H2, N5, N6), counted in Postgres so every
 * instance shares them (@shoko/db/counters).
 */

/**
 * What one request took from the counters (review 5, A). If Better Auth then refuses the
 * request, `refundAll` gives it back, so a refused request never spends a budget or a slot.
 */
export type CounterLedger = Array<{ key: string; windowMs: number; resetAt: Date }>;

async function take(db: Database, o: ConsumeOptions, ledger?: CounterLedger) {
  const result = await consumeCounter(db, o);
  if (result.allowed && ledger)
    ledger.push({ key: o.key, windowMs: o.windowMs, resetAt: result.resetAt });
  return result;
}

/**
 * Give back what `ledger` holds (and drop it from the ledger): everything, or only the
 * entries whose key `which` accepts.
 */
export async function refundAll(
  db: Database,
  ledger: CounterLedger,
  which: (key: string) => boolean = () => true,
): Promise<void> {
  for (let i = ledger.length - 1; i >= 0; i--) {
    const entry = ledger[i]!;
    if (!which(entry.key)) continue;
    ledger.splice(i, 1);
    await refundCounter(db, entry);
  }
}

/** The per-address email budgets (and their per-network shares), not the sign-up slots. */
export function isEmailBudgetKey(key: string): boolean {
  return /^(signup|resend|reset)-email:/.test(key);
}

/**
 * Sign-ups from one network whose address the email provider refused outright (400/422) in
 * an hour, before that network's sign-ups are refused (review 6, F2). Each such sign-up is
 * an account that can never be verified (it is deleted again).
 */
export const REJECTED_ADDRESSES_PER_NETWORK_PER_HOUR = 3;

const rejectedKey = (ip: string) => `email-rejected:${rateLimitKeyForIp(ip) ?? ip}`;

export async function rejectedAddressesFrom(db: Database, ip: string): Promise<number> {
  return (await peekCounter(db, rejectedKey(ip), HOUR)).count;
}

export async function recordRejectedAddress(db: Database, ip: string): Promise<void> {
  await consumeCounter(db, { key: rejectedKey(ip), windowMs: HOUR, max: Number.MAX_SAFE_INTEGER });
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Emails a sign-up sends to one address (the verification link, or "you already have an
 * account"): at most this many per hour. Over it, the sign-up still does everything else
 * (a never-verified account is still re-claimed) and sends nothing.
 */
export const SIGN_UP_EMAILS_PER_ADDRESS_PER_HOUR = 3;
/** Verification links re-sent to one address through the public resend endpoint. */
export const RESEND_EMAILS_PER_ADDRESS_PER_HOUR = 3;
/** Password-reset requests for one address per hour, whether or not it has an account. */
export const RESET_REQUESTS_PER_ADDRESS_PER_HOUR = 3;
/**
 * Of each per-address budget, one client network (an IPv6 /64) may take at most this many an
 * hour (review 4, R1), so a single attacker cannot hold all of an address's emails; the rest
 * stays for requests from anywhere else. Taken first, so a requester over its share does not
 * spend the address's budget either.
 */
export const EMAILS_PER_ADDRESS_PER_REQUESTER_PER_HOUR = 2;

/**
 * Take one from `kind`'s hourly budget for `email`: first the requester's share, then the
 * address's. False when either is used up. Counted for every address, so the answer says
 * nothing about whether an account exists.
 */
async function takeAddressBudget(
  db: Database,
  kind: string,
  address: string,
  ip: string | null,
  max: number,
  ledger?: CounterLedger,
): Promise<boolean> {
  // `address` is an `addressKey` (address.ts): valid for Better Auth, ASCII, lower-cased.
  const requester = rateLimitKeyForIp(ip);
  if (requester) {
    const share = await take(
      db,
      {
        key: `${kind}:${address}:from:${requester}`,
        windowMs: HOUR,
        max: EMAILS_PER_ADDRESS_PER_REQUESTER_PER_HOUR,
      },
      ledger,
    );
    if (!share.allowed) return false;
  }
  return (await take(db, { key: `${kind}:${address}`, windowMs: HOUR, max }, ledger)).allowed;
}

/**
 * The address's sign-up email budget. Its own budget (third security review, F1): the
 * public resend endpoint cannot spend it, and nothing a sign-up does besides emailing
 * depends on it.
 */
export async function underSignUpEmailLimit(
  db: Database,
  address: string,
  ip: string | null = null,
  ledger?: CounterLedger,
): Promise<boolean> {
  return takeAddressBudget(
    db,
    "signup-email",
    address,
    ip,
    SIGN_UP_EMAILS_PER_ADDRESS_PER_HOUR,
    ledger,
  );
}

/** The address's resend budget. */
export async function underResendLimit(
  db: Database,
  address: string,
  ip: string | null = null,
  ledger?: CounterLedger,
): Promise<boolean> {
  return takeAddressBudget(
    db,
    "resend-email",
    address,
    ip,
    RESEND_EMAILS_PER_ADDRESS_PER_HOUR,
    ledger,
  );
}

/**
 * The address's reset budget, counted for every request before Better Auth looks the
 * address up, so the refusal says nothing about whether an account exists. A budget of its
 * own, so sign-up notices sent to an address do not use up its owner's resets.
 */
export async function underResetLimit(
  db: Database,
  address: string,
  ip: string | null = null,
  ledger?: CounterLedger,
): Promise<boolean> {
  return takeAddressBudget(
    db,
    "reset-email",
    address,
    ip,
    RESET_REQUESTS_PER_ADDRESS_PER_HOUR,
    ledger,
  );
}

// ---------------------------------------------------------------------------
// Sign-up (H2, N6)
// ---------------------------------------------------------------------------

/** Sign-ups from one client address (an IPv6 /64) per hour. */
export const SIGNUPS_PER_IP_PER_HOUR = 5;
/** The same while the global brake is on. */
export const SIGNUPS_PER_IP_PER_HOUR_BRAKED = 1;
/**
 * Accounts created (or replaced) by everyone together per hour before the brake goes on.
 * The brake never refuses everyone: it lowers the per-address rate to
 * SIGNUPS_PER_IP_PER_HOUR_BRAKED, so a script cannot lock real people out by spending the
 * global budget, and logs an alert line (at most once per BRAKE_ALERT_INTERVAL_MS).
 */
export const SIGNUPS_PER_HOUR = 200;
const BRAKE_ALERT_INTERVAL_MS = 10 * MINUTE;
const GLOBAL_KEY = "signup-global";

export const TOO_MANY_SIGNUPS_FROM_NETWORK =
  "Too many accounts were created from your network. Try again later.";

export interface SignUpAttempt {
  /** The client address (CLIENT_IP_HEADER); null when unknown. */
  ip: string | null;
  /**
   * Whether this attempt creates an account (a new address, or a never-verified one that is
   * replaced). Only these count towards the global brake.
   */
  createsAccount: boolean;
  /** Called (at most every 10 minutes) when the brake is on; the caller logs an alert. */
  onBrake?: (state: { perHour: number }) => void;
  /** Records what was taken, so a request refused later can give it back. */
  ledger?: CounterLedger;
}

/**
 * Take a sign-up slot. Call it only for an attempt that passed validation (second security
 * review N6: invalid attempts and attempts for addresses that already exist must not spend
 * the global budget). Returns a user-facing refusal, or null when the sign-up may go ahead.
 *
 * The per-address limit counts every valid attempt, also for an address that already has a
 * verified account: counting only attempts that create one would let a client tell which
 * addresses are registered by watching its own allowance run out.
 */
export async function signUpRefusal(db: Database, attempt: SignUpAttempt): Promise<string | null> {
  const global = await peekCounter(db, GLOBAL_KEY, HOUR);
  const braked = global.count >= SIGNUPS_PER_HOUR;
  const key = rateLimitKeyForIp(attempt.ip);
  if (key) {
    const perIp = await take(
      db,
      {
        key: `signup-ip:${key}`,
        windowMs: HOUR,
        max: braked ? SIGNUPS_PER_IP_PER_HOUR_BRAKED : SIGNUPS_PER_IP_PER_HOUR,
      },
      attempt.ledger,
    );
    if (!perIp.allowed) return TOO_MANY_SIGNUPS_FROM_NETWORK;
  }
  if (attempt.createsAccount) {
    const taken = await take(
      db,
      { key: GLOBAL_KEY, windowMs: HOUR, max: SIGNUPS_PER_HOUR },
      attempt.ledger,
    );
    if (!taken.allowed && attempt.onBrake) {
      const alert = await consumeCounter(db, {
        key: "signup-brake-alert",
        windowMs: BRAKE_ALERT_INTERVAL_MS,
        max: 1,
      });
      if (alert.allowed) attempt.onBrake({ perHour: taken.count });
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Organizations (H2)
// ---------------------------------------------------------------------------

/** How many organizations one person may create (that are not being deleted). */
export const MAX_ORGANIZATIONS_PER_USER = 3;

type Executor = Pick<Database, "select">;

/** Organizations `userId` created that still exist and are not being deleted. */
export async function organizationsCreatedBy(db: Executor, userId: string): Promise<number> {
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

/**
 * Record that `userId` created `organizationId`, unless that would exceed
 * MAX_ORGANIZATIONS_PER_USER. Better Auth's `organizationLimit` check runs before the
 * organization exists, so two concurrent creations could both pass it; this runs after,
 * under a per-person advisory lock with the count re-read, so at most the limit of
 * creations ever get their row. Returns false when the limit was already reached: the
 * caller removes the organization it just made.
 */
export async function claimOrganizationSlot(
  db: Database,
  organizationId: string,
  userId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`org-create:${userId}`}))`);
    if ((await organizationsCreatedBy(tx, userId)) >= MAX_ORGANIZATIONS_PER_USER) return false;
    await tx
      .insert(schema.organizationStates)
      .values({ organizationId, createdByUserId: userId })
      .onConflictDoNothing();
    return true;
  });
}

// ---------------------------------------------------------------------------
// Invitation emails (N5)
// ---------------------------------------------------------------------------

/** Invitation emails one address receives per day, from every sender together. */
export const INVITATION_EMAILS_PER_RECIPIENT_PER_DAY = 3;
/** Invitation emails one person sends. */
export const INVITATION_EMAILS_PER_SENDER_PER_HOUR = 20;
export const INVITATION_EMAILS_PER_SENDER_PER_DAY = 50;
/** ...and while their account is younger than a day. */
export const INVITATION_EMAILS_PER_NEW_SENDER_PER_DAY = 5;
/** Invitation emails one organization sends. */
export const INVITATION_EMAILS_PER_ORG_PER_HOUR = 20;
export const INVITATION_EMAILS_PER_ORG_PER_DAY = 50;
/**
 * Invitation emails from everyone together per minute. Resend's default rate is 2 emails a
 * second per account; this keeps invitations to a quarter of it, so the rest is left for
 * verification and password-reset emails.
 */
export const INVITATION_EMAILS_PER_MINUTE = 30;

export type InvitationEmailRefusal =
  "organization-backoff" | "sender" | "organization" | "busy" | "recipient";

export interface InvitationEmail {
  to: string;
  senderId: string;
  /** When the sender's account was created. */
  senderCreatedAt: Date;
  organizationId: string;
  now?: Date;
}

/**
 * Take one invitation email from every budget it counts against, or say which one is used
 * up (the invitation is then created without an email; the inviter shares the link). The
 * sender's and the organization's budgets are taken before the recipient's, so a sender
 * who is over their own limit cannot use up what an address may receive from others.
 */
export async function invitationEmailRefusal(
  db: Database,
  invitation: InvitationEmail,
): Promise<InvitationEmailRefusal | null> {
  const now = invitation.now ?? new Date();
  const backoff = await peekCounter(
    db,
    invitationBackoffKey(invitation.organizationId),
    MINUTE,
    now,
  );
  if (backoff.count > 0) return "organization-backoff";
  const young = now.getTime() - invitation.senderCreatedAt.getTime() < DAY;
  const take = (key: string, windowMs: number, max: number) =>
    consumeCounter(db, { key, windowMs, max, now }).then((r) => r.allowed);
  const sender = `invite-sender:${invitation.senderId}`;
  const org = `invite-org:${invitation.organizationId}`;
  if (!(await take(`${sender}:hour`, HOUR, INVITATION_EMAILS_PER_SENDER_PER_HOUR))) return "sender";
  const perDay = young
    ? INVITATION_EMAILS_PER_NEW_SENDER_PER_DAY
    : INVITATION_EMAILS_PER_SENDER_PER_DAY;
  if (!(await take(`${sender}:day`, DAY, perDay))) return "sender";
  if (!(await take(`${org}:hour`, HOUR, INVITATION_EMAILS_PER_ORG_PER_HOUR))) return "organization";
  if (!(await take(`${org}:day`, DAY, INVITATION_EMAILS_PER_ORG_PER_DAY))) return "organization";
  if (!(await take("invite-global", MINUTE, INVITATION_EMAILS_PER_MINUTE))) return "busy";
  // Review 6, F1: the recipient's budget is keyed like every other address budget; an
  // address Shoko cannot key gets no email (the inviter shares the link).
  const recipient = addressKey(invitation.to);
  if (!recipient) return "recipient";
  const to = `invite-to:${recipient}`;
  if (!(await take(to, DAY, INVITATION_EMAILS_PER_RECIPIENT_PER_DAY))) return "recipient";
  return null;
}
