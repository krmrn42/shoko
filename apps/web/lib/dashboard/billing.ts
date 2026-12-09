import { and, eq, isNull, sql } from "drizzle-orm";
import {
  CANCELLED_SEARCHABLE_DAYS,
  CANCELLED_TEAM_SCHEDULE_FROM,
  FREE_TIER,
  SUSPENDED_MESSAGE,
  cancelledTeamSchedule,
  TEAM_PRICE_CENTS,
  applyCheckout,
  effectiveFrequency,
  formatBytes,
  formatResetDay,
  freePoolUsage,
  librariesOverFreeAllowance,
  loadBillingState,
  loadVolumeLimits,
  type BillingState,
  type SyncFrequency,
  type VolumeLimits,
} from "@shoko/billing";
import { billingAvailable, checkoutOpen } from "@shoko/config";
import { schema } from "@shoko/db";
import { ActionError, type DashboardContext } from "./context";
import { viewerLibraryScope } from "./groups";
import { requireManage, requireMember } from "./roles";

/**
 * The Billing page and its actions (D18, D33). Reading is open to every member; changing
 * anything (upgrade, portal) is owner-only (`billing.manage`). Without Stripe configured,
 * every organization is free and the actions say so. While paid plans are not on sale
 * (#350, `PAID_PLANS_ON_SALE`), Upgrade is refused and not shown; everything an existing
 * subscription needs works as before.
 */

export interface LibraryRow {
  id: string;
  name: string;
  storedBytes: number;
  /** The frequency it syncs at (free plans: daily). */
  frequency: SyncFrequency;
}

export interface Notice {
  tone: "info" | "error";
  title: string;
  body?: string;
}

export async function billingSummary(ctx: DashboardContext, now = new Date()) {
  const me = await requireMember(ctx);
  // A plain member is not shown the names of libraries they cannot read (L4).
  const scope = await viewerLibraryScope(ctx);
  const visible = (id: string) => !scope || scope.has(id);
  const orgId = ctx.actor.organizationId;
  const available = billingAvailable(ctx.config) && Boolean(ctx.billing);
  const canBuy = available && checkoutOpen(ctx.config);
  const state = await loadBillingState(ctx.db, orgId, now);
  const paid = state.plan === "paid";

  const L = schema.libraries;
  const libs = await ctx.db
    .select({ id: L.id, name: L.name, storedBytes: L.storedBytes, syncFrequency: L.syncFrequency })
    .from(L)
    .where(and(eq(L.organizationId, orgId), isNull(L.deletionRequestedAt)))
    .orderBy(sql`${L.storedBytes} desc`, L.name);
  const libraries: LibraryRow[] = libs.map((l) => ({
    id: l.id,
    name: l.name,
    storedBytes: l.storedBytes,
    frequency: effectiveFrequency(paid, l.syncFrequency),
  }));

  const storedBytes = libs.reduce((s, l) => s + l.storedBytes, 0);
  // Free: the allowance is the person's, shared by every free organization they created
  // (security review H2), so the meters show that pool, not this organization alone.
  const pool = paid ? null : await freePoolUsage(ctx.db, orgId);
  // D33: Team's 1 GB of text and 1 GB of updates a billing period, and their use.
  const volume = await loadVolumeLimits(ctx.db, orgId, now);
  // After a paid plan ended (for non-payment; a cancellation once switched on), which
  // libraries are over the free plan (names only of those this viewer may see, L4).
  const overFree = state.ending
    ? await librariesOverFreeAllowance(ctx.db, orgId, state.ending.endedAt)
    : null;

  return {
    canManage: me.can("billing.manage"),
    /** Stripe is configured: an existing subscription can be managed. */
    available,
    /** A new paid plan can be bought now (#350): Upgrade is shown. */
    canBuy,
    plan: state.plan,
    state,
    libraries: libraries.filter((l) => visible(l.id)),
    usage: { storedBytes, libraries: libs.length },
    /** Free plan only: the allowance's usage across the creator's free organizations. */
    freeAllowance: pool,
    volume,
    teamPriceCents: TEAM_PRICE_CENTS,
    /** D33: a cancelled team's schedule, once switched on (`CANCELLED_TEAM_SCHEDULE_FROM`). */
    cancelledSchedule: CANCELLED_TEAM_SCHEDULE_FROM
      ? { searchableDays: CANCELLED_SEARCHABLE_DAYS }
      : null,
    limits: FREE_TIER,
    notices: billingNotices({
      state,
      canBuy,
      storedBytes: pool?.storedBytes ?? storedBytes,
      volume,
      now,
      ...(overFree
        ? {
            overFreePlan: {
              count: overFree.length,
              names: overFree.filter((l) => visible(l.id)).map((l) => l.name),
            },
          }
        : {}),
    }),
  };
}

/** What the owner must know now, most urgent first. Shown on Billing and as a banner. */
export function billingNotices(input: {
  state: BillingState;
  /** A paid plan can be bought now (#350): only then is Upgrade offered. */
  canBuy: boolean;
  storedBytes: number;
  /** D33: the volume limits and their use; Team's are shown when reached. */
  volume?: Pick<VolumeLimits, "plan" | "stored" | "updates">;
  now?: Date;
  /** After a paid plan ended (`BillingState.ending`), the libraries over the free plan. */
  overFreePlan?: { count: number; names: string[] };
  /** D33: from when a cancelled team's schedule applies (`CANCELLED_TEAM_SCHEDULE_FROM`). */
  cancelledScheduleFrom?: Date | null;
}): Notice[] {
  const { state } = input;
  const now = input.now ?? new Date();
  const notices: Notice[] = [];
  const date = (d: Date) =>
    d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  const free = formatBytes(FREE_TIER.maxStoredBytes);
  const schedule = state.nonPayment;
  const unpaidSteps = () =>
    schedule && !schedule.ended
      ? ` If it stays unpaid and the paid plan ends, libraries over the free plan stop being searchable on ${date(schedule.hideAt)} and are deleted on ${date(schedule.deleteAt)}.`
      : "";

  if (state.plan === "free") {
    const ending = state.ending;
    if (ending) {
      const over = input.overFreePlan ?? { count: 0, names: [] };
      const which = over.names.length ? ` (${over.names.join(", ")})` : "";
      const n = over.count === 1 ? "1 library" : `${over.count} libraries`;
      const again = ending.reason === "nonpayment" ? "Upgrade again" : "Subscribe again";
      notices.push({
        tone: "error",
        title:
          ending.reason === "nonpayment"
            ? "The paid plan ended because payment failed."
            : `The Team plan ended on ${date(ending.endedAt)}.`,
        body: over.count
          ? `${n} over the free plan${which} ${now >= ending.hideAt ? (over.count === 1 ? "is no longer searchable" : "are no longer searchable") : `${over.count === 1 ? "stops" : "stop"} being searchable on ${date(ending.hideAt)}`} and ${over.count === 1 ? "is" : "are"} deleted on ${date(ending.deleteAt)}. ${again} before then to keep ${over.count === 1 ? "it" : "them"}, or delete libraries until the rest fits in the free plan.`
          : "Everything fits in the free plan, so nothing is withheld or deleted.",
      });
    }
    if (input.storedBytes > FREE_TIER.maxStoredBytes) {
      notices.push({
        tone: "error",
        title: `Over the free plan's ${free}. Nothing new is indexed.`,
        body: `Everything indexed stays searchable, and deletions at the source are still applied. ${input.canBuy ? "Upgrade, or delete" : "Delete"} libraries until the total is under ${free}.`,
      });
    }
    return notices;
  }
  if (state.syncSuspended) {
    notices.push({
      tone: "error",
      title: "Payment failed. Libraries do not sync.",
      body: `${SUSPENDED_MESSAGE}${unpaidSteps()}`,
    });
  } else if (state.graceEndsAt) {
    notices.push({
      tone: "error",
      title: "Payment failed.",
      body: `Update the card in Manage billing by ${date(state.graceEndsAt)}, or syncing stops. Search keeps working.${unpaidSteps()}`,
    });
  }
  const volume = input.volume;
  if (volume?.plan === "team") {
    if (volume.stored.usedBytes >= volume.stored.limitBytes) {
      notices.push({
        tone: "error",
        title: `The Team plan's ${formatBytes(volume.stored.limitBytes)} of text is full. Nothing new is indexed.`,
        body: "Everything indexed stays searchable, and deletions and changes that fit are still applied. Delete a library, or narrow one to fewer repositories, projects, spaces or teams, to make room.",
      });
    }
    if (volume.updates.enforced && volume.updates.usedBytes >= volume.updates.limitBytes) {
      notices.push({
        tone: "error",
        title: `The Team plan's ${formatBytes(volume.updates.limitBytes)} of updates this billing period is used up.`,
        body: `Changed documents keep their indexed version, searchable, and are updated within a day after the limit resets on ${formatResetDay(volume.updates.period.end)}. Deletions are still applied.`,
      });
    }
  }
  const cancelAt = state.row?.cancelAtPeriodEnd ? state.row.cancelAt : null;
  if (cancelAt) {
    // What the plan's end will start, by the same rule the tick applies once it has ended.
    const after = cancelledTeamSchedule(
      { ...state.row!, plan: "free", stripeStatus: "canceled", endedAt: cancelAt },
      input.cancelledScheduleFrom !== undefined
        ? input.cancelledScheduleFrom
        : CANCELLED_TEAM_SCHEDULE_FROM,
    );
    const kept = after
      ? `Libraries over the free plan stay searchable until ${date(after.hideAt)}, then stop being searchable and are deleted on ${date(after.deleteAt)}; the owners get an email when the plan ends.`
      : "Nothing is deleted and everything stays searchable.";
    notices.push({
      tone: "info",
      title: `The Team plan ends on ${date(cancelAt)}.`,
      body: `Then the free plan applies: ${free}, ${FREE_TIER.maxLibraries} libraries, daily sync. ${kept} Only the ${FREE_TIER.maxLibraries} oldest libraries keep syncing, and nothing new is added while they hold more than ${free}.`,
    });
  }
  return notices;
}

// ---------------------------------------------------------------------------
// Actions (owner only)
// ---------------------------------------------------------------------------

function gateway(ctx: DashboardContext) {
  if (!billingAvailable(ctx.config) || !ctx.billing) {
    throw new ActionError("Paid plans are not available yet.");
  }
  return ctx.billing;
}

async function subscriptionRow(ctx: DashboardContext) {
  const [row] = await ctx.db
    .select()
    .from(schema.subscriptions)
    .where(eq(schema.subscriptions.organizationId, ctx.actor.organizationId));
  return row ?? null;
}

/** What Upgrade answers while paid plans are not on sale (#350); the pricing page says the same. */
export const NOT_ON_SALE =
  "Paid plans cannot be purchased yet. Everyone is on the free plan for now.";

/** Upgrade: a Checkout session for this organization's own Stripe customer. Returns its URL. */
export async function startCheckout(ctx: DashboardContext): Promise<string> {
  await requireManage(ctx, "billing.manage");
  const stripe = gateway(ctx);
  // #350: refused here, not only by hiding the button, so no request can start a plan.
  if (!checkoutOpen(ctx.config)) throw new ActionError(NOT_ON_SALE);
  const orgId = ctx.actor.organizationId;
  const state = await loadBillingState(ctx.db, orgId);
  if (state.plan === "paid")
    throw new ActionError("This organization is already on the Team plan.");

  let customerId = (await subscriptionRow(ctx))?.stripeCustomerId ?? null;
  if (!customerId) {
    const [org] = await ctx.db
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId));
    const [user] = await ctx.db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, ctx.actor.userId));
    customerId = await stripe.createCustomer({
      organizationId: orgId,
      name: org?.name ?? orgId,
      email: user?.email ?? "",
    });
    const S = schema.subscriptions;
    await ctx.db
      .insert(S)
      .values({ organizationId: orgId, stripeCustomerId: customerId })
      .onConflictDoUpdate({
        target: S.organizationId,
        set: {
          stripeCustomerId: sql`coalesce(${S.stripeCustomerId}, excluded.stripe_customer_id)`,
        },
      });
    customerId = (await subscriptionRow(ctx))!.stripeCustomerId!;
  } else {
    // Security review F5: a plan that ended unpaid is paid off before a new one starts, or a
    // new card and $20 would bring back libraries and limits while the old invoices stay open.
    const unpaid = await stripe.unpaidInvoices(customerId);
    if (unpaid.length) {
      const due = unpaid.reduce((s, i) => s + i.amountDueCents, 0);
      const one = unpaid.length === 1;
      throw new ActionError(
        `This organization has ${one ? "an unpaid invoice" : `${unpaid.length} unpaid invoices`} of $${(due / 100).toFixed(2)} from its last paid plan. Pay ${one ? "it" : "them"} in Manage billing first, then upgrade.`,
      );
    }
  }
  const base = ctx.config.web.publicUrl;
  return stripe.createCheckoutSession({
    customerId,
    organizationId: orgId,
    successUrl: `${base}/app/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${base}/app/billing?checkout=cancelled`,
  });
}

/** Manage billing: the Stripe customer portal (card, invoices, cancel). Returns its URL. */
export async function openPortal(ctx: DashboardContext): Promise<string> {
  await requireManage(ctx, "billing.manage");
  const stripe = gateway(ctx);
  const customerId = (await subscriptionRow(ctx))?.stripeCustomerId;
  if (!customerId) throw new ActionError("There is no billing account yet. Upgrade first.");
  return stripe.createPortalSession({
    customerId,
    returnUrl: `${ctx.config.web.publicUrl}/app/billing`,
  });
}

/**
 * The success page: confirm the Checkout session with Stripe and apply it at once, so the
 * plan shows as paid even if the webhook is slow. The session must belong to this
 * organization and its customer.
 */
export async function confirmCheckout(ctx: DashboardContext, sessionId: string): Promise<boolean> {
  await requireMember(ctx);
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return false;
  const stripe = gateway(ctx);
  const session = await stripe.retrieveCheckoutSession(sessionId);
  const orgId = ctx.actor.organizationId;
  if (session.organizationId !== orgId || !session.complete) return false;
  if (!session.subscriptionId || !session.customerId) return false;
  const result = await ctx.db.transaction((tx) =>
    applyCheckout(
      tx,
      {
        organizationId: orgId,
        subscriptionId: session.subscriptionId!,
        customerId: session.customerId!,
      },
      stripe.webhookDeps(),
    ),
  );
  return result.outcome === "applied";
}
