import { and, eq, gte, inArray, isNull, like, lte, sql } from "drizzle-orm";
import {
  DEFAULT_SPEND_CEILING_CENTS,
  FREE_TIER,
  MAX_SPEND_CEILING_CENTS,
  MIN_SPEND_CEILING_CENTS,
  PAID_MINIMUM_CENTS,
  PRICE_CENTS_PER_GB_MONTH,
  SUSPENDED_MESSAGE,
  accruedUnits,
  applyCheckout,
  billableBytes,
  calendarMonthWindow,
  closedDays,
  creditTier,
  dailyUnits,
  effectiveCeilingCents,
  effectiveFrequency,
  formatBytes,
  freePoolUsage,
  invoiceCents,
  librariesOverFreeAllowance,
  limitStanding,
  limitStopsGrowth,
  loadBillingState,
  nextPeriodUnits,
  projectWindow,
  remainingDays,
  tierCondition,
  usageCents,
  windowFor,
  type BillingState,
  type LimitStanding,
  type SyncFrequency,
} from "@shoko/billing";
import { billingAvailable } from "@shoko/config";
import { schema } from "@shoko/db";
import { ActionError, ValidationError, type DashboardContext } from "./context";
import { viewerLibraryScope } from "./groups";
import { requireManage, requireMember } from "./roles";

/**
 * The Billing page and its actions (D5, D6, D18). Reading is open to every member;
 * changing anything (upgrade, portal, spending limit) is owner-only (`billing.manage`).
 * Without Stripe configured, every organization is free and the actions say so.
 */

export interface LibraryBill {
  id: string;
  name: string;
  deleted: boolean;
  storedBytes: number;
  /** The size it is billed at: hourly and 5-minute libraries have a floor (MIN_BILLABLE_BYTES). */
  billedBytes: number;
  /** The frequency it is billed at (free plans: daily). */
  frequency: SyncFrequency;
  /** Closed days this period, in cents, before the minimum. */
  costSoFarCents: number;
  /** A 30-day month at today's size and frequency, in cents. */
  monthlyCents: number;
}

export interface Notice {
  tone: "info" | "error";
  title: string;
  body?: string;
}

const PERCENT_WARN = 0.8;

function gb(bytes: number) {
  return bytes / 1e9;
}

/** "$1,500.00". */
function cents(value: number) {
  return `$${(value / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "until the first …" → "Until the first …". */
function sentence(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export async function billingSummary(ctx: DashboardContext, now = new Date()) {
  const me = await requireMember(ctx);
  // A plain member is not shown the names of libraries they cannot read (L4).
  const scope = await viewerLibraryScope(ctx);
  const visible = (id: string) => !scope || scope.has(id);
  const orgId = ctx.actor.organizationId;
  const available = billingAvailable(ctx.config) && Boolean(ctx.billing);
  const state = await loadBillingState(ctx.db, orgId, now);
  const paid = state.plan === "paid";
  const row = state.row;

  const L = schema.libraries;
  const libs = await ctx.db
    .select({ id: L.id, name: L.name, storedBytes: L.storedBytes, syncFrequency: L.syncFrequency })
    .from(L)
    .where(and(eq(L.organizationId, orgId), isNull(L.deletionRequestedAt)))
    .orderBy(sql`${L.storedBytes} desc`, L.name);

  const window = paid ? windowFor(row, now) : calendarMonthWindow(now);
  const { firstDay, lastDay } = closedDays(window, now);
  const LU = schema.libraryUsageDays;
  const history =
    lastDay < firstDay
      ? []
      : await ctx.db
          .select({
            libraryId: LU.libraryId,
            name: sql<string>`max(${LU.libraryName})`,
            units: sql<string>`sum(${LU.weightedGbDays})::text`,
          })
          .from(LU)
          .where(and(eq(LU.organizationId, orgId), gte(LU.day, firstDay), lte(LU.day, lastDay)))
          .groupBy(LU.libraryId);
  const accruedByLibrary = new Map(history.map((h) => [h.libraryId, Number(h.units)]));

  const libraries: LibraryBill[] = libs.map((l) => {
    const frequency = effectiveFrequency(paid, l.syncFrequency);
    return {
      id: l.id,
      name: l.name,
      deleted: false,
      storedBytes: l.storedBytes,
      billedBytes: billableBytes(l.storedBytes, frequency),
      frequency,
      costSoFarCents: usageCents(accruedByLibrary.get(l.id) ?? 0),
      monthlyCents:
        gb(billableBytes(l.storedBytes, frequency)) * PRICE_CENTS_PER_GB_MONTH[frequency],
    };
  });
  const live = new Set(libs.map((l) => l.id));
  for (const h of history) {
    if (live.has(h.libraryId) || Number(h.units) <= 0) continue;
    libraries.push({
      id: h.libraryId,
      name: h.name,
      deleted: true,
      storedBytes: 0,
      billedBytes: 0,
      frequency: "daily",
      costSoFarCents: usageCents(Number(h.units)),
      monthlyCents: 0,
    });
  }

  const storedBytes = libs.reduce((s, l) => s + l.storedBytes, 0);
  // Free: the allowance is the person's, shared by every free organization they created
  // (security review H2), so the meters show that pool, not this organization alone.
  const pool = paid ? null : await freePoolUsage(ctx.db, orgId);
  const todayUnits = libs.reduce(
    (s, l) => s + dailyUnits(l.storedBytes, effectiveFrequency(paid, l.syncFrequency)),
    0,
  );
  const accrued = await accruedUnits(ctx.db, orgId, window, now);
  const projection = projectWindow({
    accruedUnits: accrued,
    dailyUnits: todayUnits,
    remainingDays: remainingDays(window, now),
  });
  // N7: the limit in force is the owner's, capped by the tier the payment history allows.
  const tier = await creditTier(ctx.db, orgId, row);
  const ownerCeilingCents = row?.spendCeilingCents ?? null;
  const ceilingCents = paid ? effectiveCeilingCents(ownerCeilingCents, tier) : null;
  // #201: what a 30-day period at today's size costs, and whether the limit stops growth (the
  // N7 hold) or only alerts.
  const nextUnits = nextPeriodUnits(todayUnits);
  const stopsGrowth = paid && limitStopsGrowth(tier);
  // Issue #277: the same rule as the spending-limit email, so the page it links to agrees.
  const limit =
    ceilingCents === null
      ? null
      : {
          ...(await limitStanding(ctx.db, orgId, {
            ceilingCents,
            periodStart: window.start,
            projectedUnits: projection.units,
            nextUnits,
            stopsGrowth,
          })),
          ceilingCents,
          nextPeriodCents: invoiceCents(nextUnits),
          holdCondition: tierCondition(tier),
        };
  // N7: after an ending for non-payment, which libraries are over the free plan (names
  // only of those this viewer may see, L4).
  const nonPaymentOver =
    state.nonPayment?.ended && row?.endedForNonpaymentAt
      ? await librariesOverFreeAllowance(ctx.db, orgId, row.endedForNonpaymentAt)
      : null;

  return {
    canManage: me.can("billing.manage"),
    available,
    plan: state.plan,
    state,
    window,
    libraries: libraries.filter((l) => visible(l.id)),
    usage: { storedBytes, libraries: libs.length },
    /** Free plan only: the allowance's usage across the creator's free organizations. */
    freeAllowance: pool,
    accruedCents: usageCents(accrued),
    projection,
    /** Paid only: a 30-day period at today's sizes, minimum included (#201). */
    nextPeriodCents: paid ? invoiceCents(nextUnits) : null,
    /** Paid only: the N7 hold, under which the limit stops growth (#201). */
    limitStopsGrowth: stopsGrowth,
    ceilingCents,
    /** The owner's own limit (may be above `ceilingCents` while the tier caps it). */
    ownerCeilingCents,
    /** N7: the highest limit allowed now, and when it rises. */
    ceilingTier: { ...tier, condition: tierCondition(tier) },
    minimumCents: PAID_MINIMUM_CENTS,
    limits: FREE_TIER,
    prices: PRICE_CENTS_PER_GB_MONTH,
    notices: billingNotices({
      state,
      storedBytes: pool?.storedBytes ?? storedBytes,
      limit,
      now,
      ...(nonPaymentOver
        ? {
            overFreePlan: {
              count: nonPaymentOver.length,
              names: nonPaymentOver.filter((l) => visible(l.id)).map((l) => l.name),
            },
          }
        : {}),
    }),
  };
}

/** What the owner must know now, most urgent first. Shown on Billing and as a banner. */
export function billingNotices(input: {
  state: BillingState;
  storedBytes: number;
  /** Where the projections stand against the limit in force (`limitStanding`); null on the free plan. */
  limit:
    | (Pick<
        LimitStanding,
        "projectionReached" | "nextPeriodReached" | "stopsGrowth" | "cappedLibraries" | "share"
      > & {
        ceilingCents: number;
        /** A 30-day period at today's size. */
        nextPeriodCents: number;
        /** When the N7 hold ends: "until the first monthly invoice is paid", or "while a payment is failing". */
        holdCondition: string | null;
      })
    | null;
  now?: Date;
  /** N7: after an ending for non-payment, the libraries over the free plan. */
  overFreePlan?: { count: number; names: string[] };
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
    if (schedule?.ended) {
      const over = input.overFreePlan ?? { count: 0, names: [] };
      const which = over.names.length ? ` (${over.names.join(", ")})` : "";
      const n = over.count === 1 ? "1 library" : `${over.count} libraries`;
      notices.push({
        tone: "error",
        title: "The paid plan ended because payment failed.",
        body: over.count
          ? `${n} over the free plan${which} ${now >= schedule.hideAt ? (over.count === 1 ? "is no longer searchable" : "are no longer searchable") : `${over.count === 1 ? "stops" : "stop"} being searchable on ${date(schedule.hideAt)}`} and ${over.count === 1 ? "is" : "are"} deleted on ${date(schedule.deleteAt)}. Upgrade again before then to keep ${over.count === 1 ? "it" : "them"}, or delete libraries until the rest fits in the free plan.`
          : "Everything fits in the free plan, so nothing is withheld or deleted.",
      });
    }
    if (input.storedBytes > FREE_TIER.maxStoredBytes) {
      notices.push({
        tone: "error",
        title: `Over the free plan's ${free}. Nothing new is indexed.`,
        body: `Everything indexed stays searchable, and deletions at the source are still applied. Upgrade, or delete libraries until the total is under ${free}.`,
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
  const limit = input.limit;
  if (limit?.stopsGrowth) {
    // The N7 hold (#201): the limit stops growth. `limitStanding`'s invariant: say which
    // holds, and of a hold-back only what is known.
    const hold = sentence(limit.holdCondition ?? "until the first monthly invoice is paid");
    if (limit.projectionReached || limit.nextPeriodReached) {
      notices.push({
        tone: "error",
        title: "The monthly spending limit is reached.",
        body: `${hold}, a new paid organization's limit stops growth: new and grown documents are not indexed while they would take this period's bill, or 30 days at today's size, over it. Deletions and changes that fit are still applied, and search keeps working.`,
      });
    } else if (limit.cappedLibraries > 0) {
      notices.push({
        tone: "error",
        title: "The monthly spending limit held back new content.",
        body: `${hold}, a new paid organization's limit stops growth. The last sync left out new or grown documents that would have taken the bill over the limit. The next sync adds what fits; deletions and changes that fit are still applied, and search keeps working.`,
      });
    } else if (limit.share >= PERCENT_WARN) {
      notices.push({
        tone: "info",
        title: "Close to the monthly spending limit.",
        body: `${hold}, new content stops being indexed when adding it would take this period's bill, or 30 days at today's size, over the limit.`,
      });
    }
  } else if (limit) {
    // #201: past the hold the limit is a budget. It never stops growth, so the notices say
    // what the bill will be and how to lower it.
    const growthGoesOn =
      "Shoko keeps indexing: new and grown documents are indexed and billed. To lower the bill, delete or narrow a library, or sync it less often.";
    if (limit.projectionReached) {
      notices.push({
        tone: "error",
        title: "The projected bill has reached the monthly spending limit.",
        body: growthGoesOn,
      });
    } else if (limit.nextPeriodReached) {
      notices.push({
        tone: "error",
        title: "At today's size, the next period's bill reaches the monthly spending limit.",
        body: `30 days at today's size cost about ${cents(limit.nextPeriodCents)}, against a limit of ${cents(limit.ceilingCents)}: content added late in a period is billed in full from the next one. ${growthGoesOn}`,
      });
    } else if (limit.share >= PERCENT_WARN) {
      notices.push({
        tone: "info",
        title: "Close to the monthly spending limit.",
        body: "Owners get an email when this period's bill, or 30 days at today's size, reaches it. Indexing does not stop at the limit: what is indexed is billed.",
      });
    }
  }
  const cancelAt = state.row?.cancelAtPeriodEnd ? state.row.cancelAt : null;
  if (cancelAt) {
    notices.push({
      tone: "info",
      title: `The paid plan ends on ${date(cancelAt)}.`,
      body: `Then the free plan applies: ${free}, ${FREE_TIER.maxLibraries} libraries, daily sync. Nothing is deleted and everything stays searchable. Only the ${FREE_TIER.maxLibraries} oldest libraries keep syncing, and nothing new is added while they hold more than ${free}.`,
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

/** Upgrade: a Checkout session for this organization's own Stripe customer. Returns its URL. */
export async function startCheckout(ctx: DashboardContext): Promise<string> {
  await requireManage(ctx, "billing.manage");
  const stripe = gateway(ctx);
  const orgId = ctx.actor.organizationId;
  const state = await loadBillingState(ctx.db, orgId);
  if (state.plan === "paid")
    throw new ActionError("This organization is already on the paid plan.");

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
    // new card and $5 would bring back libraries and limits while the old invoices stay open.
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

/** The monthly spending limit, in whole dollars from the form. */
export async function setSpendCeiling(ctx: DashboardContext, dollarsText: string): Promise<number> {
  await requireManage(ctx, "billing.manage");
  const text = dollarsText.trim().replace(/^\$/, "");
  const dollars = Number(text);
  const min = MIN_SPEND_CEILING_CENTS / 100;
  const max = MAX_SPEND_CEILING_CENTS / 100;
  if (!/^\d+$/.test(text) || dollars < min || dollars > max) {
    throw new ValidationError({
      ceiling: `Enter whole dollars from ${min} to ${max.toLocaleString("en")}.`,
    });
  }
  const cents = dollars * 100;
  // N7: a new paid organization's limit is capped until it has paid for usage (F5: and at
  // the first tier while a payment is failing).
  const orgId = ctx.actor.organizationId;
  const tier = await creditTier(ctx.db, orgId, (await loadBillingState(ctx.db, orgId)).row);
  if (cents > tier.maxCents) {
    throw new ValidationError({
      ceiling: `The limit can be at most $${(tier.maxCents / 100).toLocaleString("en")} ${tierCondition(tier)}. ${tier.pastDue ? "Update the card in Manage billing first." : "Then you can raise it."}`,
    });
  }
  const S = schema.subscriptions;
  await ctx.db
    .insert(S)
    .values({ organizationId: ctx.actor.organizationId, spendCeilingCents: cents })
    .onConflictDoUpdate({ target: S.organizationId, set: { spendCeilingCents: cents } });
  // Libraries held back by the old limit try again on the next tick.
  await ctx.db
    .update(schema.libraries)
    .set({ nextSyncAt: new Date() })
    .where(
      and(
        eq(schema.libraries.organizationId, ctx.actor.organizationId),
        inArray(schema.libraries.status, ["limit_reached", "error"]),
        like(schema.libraries.lastError, "%monthly spending limit%"),
      ),
    );
  return cents;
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

export { DEFAULT_SPEND_CEILING_CENTS };
