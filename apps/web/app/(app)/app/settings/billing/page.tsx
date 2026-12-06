import Link from "next/link";
import { Facts, Meter, Notice, Section, TBody, THead, Table, Td, Th, Tr } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { NOT_ON_SALE, billingSummary, confirmCheckout } from "@/lib/dashboard/billing";
import { MIN_BILLABLE_BYTES, TEAM_VOLUME_BYTES } from "@shoko/billing";
import { FREE_LIBRARY_CREATIONS_PER_DAY } from "@shoko/billing/units";
import { FREE_PERSON_DAILY_EMBED_BYTES } from "@shoko/config/free-embedding";
import { FREQUENCY_LABEL, formatBytes, formatCents, formatDate } from "@/lib/format";
import { AutoRefresh } from "../../_components/auto-refresh";
import { PortalButton, SpendCeilingForm, UpgradeButton } from "./billing-forms";

export const metadata = { title: "Billing" };

const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getDashboardContext("/app/settings/billing");
  const params = await searchParams;
  const checkout = typeof params.checkout === "string" ? params.checkout : null;
  const sessionId = typeof params.session_id === "string" ? params.session_id : null;
  // Back from Checkout: apply the session at once rather than wait for the webhook.
  if (checkout === "success" && sessionId && SESSION_ID.test(sessionId) && ctx.billing) {
    await confirmCheckout(ctx, sessionId).catch(() => false);
  }

  const b = await billingSummary(ctx);
  const free = b.plan === "free";
  const row = b.state.row;
  const owner = b.canManage;
  const waitingForStripe = checkout === "success" && free;

  return (
    <>
      <p className="mb-10 max-w-prose text-sm text-muted">
        You pay for the text Shoko stores, by how often it syncs. Searches are not metered.
      </p>
      <AutoRefresh active={waitingForStripe} />
      <div className="space-y-12">
        {checkout === "success" ? (
          <Notice
            tone={free ? "info" : "success"}
            title={
              free
                ? "Back from Stripe. The plan updates in a few seconds."
                : "You are on the paid plan."
            }
          />
        ) : checkout === "cancelled" ? (
          <Notice title="Checkout cancelled. Nothing changed." />
        ) : null}

        {b.notices.map((n) => (
          <Notice key={n.title} tone={n.tone} title={n.title}>
            {n.body}
          </Notice>
        ))}

        <Facts
          items={[
            {
              label: "Plan",
              value: free
                ? "Free"
                : b.state.row?.state === "past_due"
                  ? "Paid, payment failed"
                  : row?.cancelAtPeriodEnd && row.cancelAt
                    ? `Paid until ${formatDate(row.cancelAt)}`
                    : "Paid",
            },
            { label: "Stored text", value: formatBytes(b.usage.storedBytes) },
            { label: "Libraries", value: b.usage.libraries },
            ...(b.freeAllowance && b.freeAllowance.organizations > 1
              ? [
                  {
                    label: "Free allowance",
                    value: `Shared by ${b.freeAllowance.organizations} organizations`,
                  },
                ]
              : []),
            ...(free
              ? []
              : [
                  {
                    label: "This period",
                    value: `${formatDate(b.window.start)} to ${formatDate(b.window.end)}`,
                  },
                  { label: "So far", value: formatCents(b.accruedCents) },
                  { label: "Projected", value: formatCents(b.projection.cents) },
                  {
                    label: "Spending limit",
                    value: b.ceilingCents === null ? "None" : formatCents(b.ceilingCents),
                  },
                ]),
          ]}
        />

        <Section
          id="plan"
          title={free ? "Paid plan" : "Payment"}
          description={
            free
              ? `Pay per GB with no size limit, hourly and 5-minute sync, any number of libraries. Each billing period it updates up to the larger of ${formatBytes(TEAM_VOLUME_BYTES)} and the most text you stored in it. $${b.minimumCents / 100} a month minimum.`
              : "Invoices, card and cancelling are in Manage billing, on Stripe."
          }
          actions={
            owner && b.available ? (
              free ? (
                // F5: a former customer pays an unpaid invoice (and sees old ones) in Manage
                // billing; Upgrade is refused until nothing is unpaid. #350: no Upgrade while
                // paid plans are not on sale.
                b.canBuy || row?.stripeCustomerId ? (
                  <div className="flex flex-wrap gap-3">
                    {b.canBuy ? <UpgradeButton /> : null}
                    {row?.stripeCustomerId ? <PortalButton /> : null}
                  </div>
                ) : null
              ) : row?.stripeCustomerId ? (
                <PortalButton />
              ) : null
            ) : null
          }
        >
          {free && !b.canBuy ? (
            <p className="text-sm text-muted">{NOT_ON_SALE}</p>
          ) : !b.available ? (
            <p className="text-sm text-muted">
              Paid plans are not available yet. Everyone is on the free plan for now.
            </p>
          ) : !owner ? (
            <p className="text-sm text-muted">Only the owner can change billing.</p>
          ) : null}
        </Section>

        {free ? (
          <Section
            id="limits"
            title="Free allowance"
            description="It belongs to the person who created this organization and is shared by every free organization they created. At a limit, nothing new is indexed. Search keeps working."
          >
            <div className="max-w-form space-y-6">
              <Meter
                label="Stored text"
                value={b.freeAllowance?.storedBytes ?? b.usage.storedBytes}
                max={b.limits.maxStoredBytes}
                detail={`${formatBytes(b.freeAllowance?.storedBytes ?? b.usage.storedBytes)} of ${formatBytes(b.limits.maxStoredBytes)}`}
              />
              <Meter
                label="Libraries"
                value={b.freeAllowance?.libraries ?? b.usage.libraries}
                max={b.limits.maxLibraries}
                detail={`${b.freeAllowance?.libraries ?? b.usage.libraries} of ${b.limits.maxLibraries}`}
              />
              <p className="text-sm text-muted">
                Sync runs once a day on the free plan. Each person may also index up to{" "}
                {formatBytes(FREE_PERSON_DAILY_EMBED_BYTES)} of text and add up to{" "}
                {FREE_LIBRARY_CREATIONS_PER_DAY} libraries a day (UTC), across the free
                organizations they created; deleting a library gives neither back.
              </p>
            </div>
          </Section>
        ) : (
          <Section
            id="limit"
            title="Spending limit"
            description={`New content stops being indexed when adding it would take the projected bill for the period over the limit. Search keeps working. The $${b.minimumCents / 100} minimum includes what 1 GB at daily sync uses in 30 days, so a projected bill of $${b.minimumCents / 100}.00 alone does not mean the limit is reached.`}
          >
            {b.ceilingTier.condition ? (
              <p className="mb-4 max-w-prose text-sm text-muted">
                The limit can be at most {formatCents(b.ceilingTier.maxCents)}{" "}
                {b.ceilingTier.condition}
                {b.ceilingTier.next ? `, then ${formatCents(b.ceilingTier.next.maxCents)}` : ""}.
                Paid invoices so far: {b.ceilingTier.paidInvoices}.
              </p>
            ) : null}
            {owner ? (
              <div className="max-w-form">
                <SpendCeilingForm
                  dollars={b.ceilingCents === null ? null : Math.round(b.ceilingCents / 100)}
                />
              </div>
            ) : null}
          </Section>
        )}

        {b.updates ? (
          <Section
            id="updates"
            title="Updates"
            description={`Each billing period the paid plan updates up to the larger of ${formatBytes(TEAM_VOLUME_BYTES)} and the most text you stored in it. Updates are changed documents, and new text that replaces text deleted in the period; a first import does not count. At the limit, changed documents keep their indexed version, searchable, and go in by themselves after the limit resets; moved, renamed or re-added text is not searchable until then.`}
          >
            <div className="max-w-form">
              <Meter
                label="Updates this billing period"
                value={b.updates.usedBytes}
                max={b.updates.limitBytes}
                detail={`${formatBytes(b.updates.usedBytes)} of ${formatBytes(b.updates.limitBytes)}, resets on ${formatDate(b.updates.resetsAt)}`}
              />
            </div>
          </Section>
        ) : null}

        <Section
          id="by-library"
          title={free ? "By library" : "This period by library"}
          description={
            free
              ? undefined
              : "Before the minimum. Each day counts a library's largest size that day."
          }
        >
          {b.libraries.length === 0 ? (
            <p className="text-sm text-muted">
              No libraries yet. <Link href="/app/libraries/new">Add one</Link>.
            </p>
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>Library</Th>
                  <Th className="hidden sm:table-cell">Sync</Th>
                  <Th className="text-right">Stored</Th>
                  {free ? null : (
                    <>
                      <Th className="text-right">So far</Th>
                      <Th className="hidden text-right sm:table-cell">Per 30 days</Th>
                    </>
                  )}
                </Tr>
              </THead>
              <TBody>
                {b.libraries.map((l) => (
                  <Tr key={l.id}>
                    <Td>
                      {l.deleted ? (
                        <span className="text-muted">{l.name} (deleted)</span>
                      ) : (
                        <Link href={`/app/libraries/${l.id}`} className="font-medium">
                          {l.name}
                        </Link>
                      )}
                    </Td>
                    <Td className="hidden sm:table-cell">
                      {l.deleted ? "—" : FREQUENCY_LABEL[l.frequency]}
                    </Td>
                    <Td className="text-right whitespace-nowrap tabular-nums">
                      {l.deleted ? "—" : formatBytes(l.storedBytes)}
                      {!free && !l.deleted && l.billedBytes > l.storedBytes ? (
                        <span className="block text-xs text-muted">
                          billed as {formatBytes(l.billedBytes)}
                        </span>
                      ) : null}
                    </Td>
                    {free ? null : (
                      <>
                        <Td className="text-right tabular-nums">{formatCents(l.costSoFarCents)}</Td>
                        <Td className="hidden text-right tabular-nums sm:table-cell">
                          {l.deleted ? "—" : formatCents(l.monthlyCents)}
                        </Td>
                      </>
                    )}
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Section>

        <Section
          id="prices"
          title="Prices"
          description={`Per GB of stored text, per month. 1 GB is 1,000,000,000 bytes. $${b.minimumCents / 100} minimum on the paid plan; it includes the first GB at daily sync. Hourly libraries are billed as at least ${formatBytes(MIN_BILLABLE_BYTES.hourly)}, every-5-minutes libraries as at least ${formatBytes(MIN_BILLABLE_BYTES.live)}.`}
        >
          <div className="max-w-form">
            <Table>
              <THead>
                <Tr>
                  <Th>Sync</Th>
                  <Th className="text-right">Per GB a month</Th>
                </Tr>
              </THead>
              <TBody>
                {(["daily", "hourly", "live"] as const).map((f) => (
                  <Tr key={f}>
                    <Td>{FREQUENCY_LABEL[f]}</Td>
                    <Td className="text-right tabular-nums">{formatCents(b.prices[f])}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
        </Section>

        <Section id="at-limits" title="At a limit">
          <ul className="max-w-prose list-disc space-y-2 pl-5 text-sm">
            <li>
              Free allowance full: syncs keep applying deletions and changes that fit, nothing new
              is added, and the library shows Limit reached. What is indexed stays searchable.
            </li>
            <li>Spending limit reached: the same. Raise the limit to index the rest.</li>
            <li>
              Updates limit reached (paid plan): changed documents keep their indexed version,
              searchable, and wait with the other updates until the limit resets at the end of the
              billing period; moved, renamed or re-added text is not searchable until then. The
              library shows Limit reached. Deletions are still applied.
            </li>
            <li>
              Payment failed: libraries keep syncing for 7 days, then stop until the card is fixed.
              Search keeps working.
            </li>
            <li>
              Not paid in the end: when Stripe gives up and the paid plan ends, the owners get an
              email. Libraries over the free plan stop being searchable 14 days after the failed
              payment and are deleted after 30.
              {/* #350: no upgrade is offered while paid plans are not on sale. */}
              {b.canBuy ? " Upgrade again before then to keep them." : null}
            </li>
            <li>
              Cancelled: the paid plan runs to the end of the period, then the free plan applies.
              Nothing is deleted. Only the {b.limits.maxLibraries} oldest libraries keep syncing,
              and nothing new is added while they hold more than{" "}
              {formatBytes(b.limits.maxStoredBytes)}.
            </li>
          </ul>
        </Section>
      </div>
    </>
  );
}
