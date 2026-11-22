import Link from "next/link";
import {
  Facts,
  Meter,
  Notice,
  PageHeader,
  Section,
  TBody,
  THead,
  Table,
  Td,
  Th,
  Tr,
} from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { billingSummary, confirmCheckout } from "@/lib/dashboard/billing";
import { FREQUENCY_LABEL, formatBytes, formatCents, formatDate } from "@/lib/format";
import { AutoRefresh } from "../_components/auto-refresh";
import { PortalButton, SpendCeilingForm, UpgradeButton } from "./billing-forms";

export const metadata = { title: "Billing" };

const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getDashboardContext("/app/billing");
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
      <PageHeader
        title="Billing"
        description="You pay for the text Shoko stores, by how often it syncs. Searches are not metered."
      />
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
              ? `Pay per GB with no size limit, hourly and 5-minute sync, any number of libraries. $${b.minimumCents / 100} a month minimum.`
              : "Invoices, card and cancelling are in Manage billing, on Stripe."
          }
          actions={
            owner && b.available ? (
              free ? (
                <UpgradeButton />
              ) : row?.stripeCustomerId ? (
                <PortalButton />
              ) : null
            ) : null
          }
        >
          {!b.available ? (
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
            title="Free plan limits"
            description="Reaching a limit stops new content from being indexed. Search keeps working."
          >
            <div className="max-w-xl space-y-6">
              <Meter
                label="Stored text"
                value={b.usage.storedBytes}
                max={b.limits.maxStoredBytes}
                detail={`${formatBytes(b.usage.storedBytes)} of ${formatBytes(b.limits.maxStoredBytes)}`}
              />
              <Meter
                label="Libraries"
                value={b.usage.libraries}
                max={b.limits.maxLibraries}
                detail={`${b.usage.libraries} of ${b.limits.maxLibraries}`}
              />
              <p className="text-sm text-muted">Sync runs once a day on the free plan.</p>
            </div>
          </Section>
        ) : (
          <Section
            id="limit"
            title="Spending limit"
            description="When the projected bill for the period reaches the limit, new content stops being indexed. Search keeps working."
          >
            {owner ? (
              <div className="max-w-md">
                <SpendCeilingForm
                  dollars={b.ceilingCents === null ? null : Math.round(b.ceilingCents / 100)}
                />
              </div>
            ) : null}
          </Section>
        )}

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
          description={`Per GB of stored text, per month. 1 GB is 1,000,000,000 bytes. $${b.minimumCents / 100} minimum on the paid plan; it includes the first GB at daily sync.`}
        >
          <div className="max-w-md">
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
              Free plan full: Shoko indexes what fits and stops. What is indexed stays searchable.
            </li>
            <li>Spending limit reached: the same. Raise the limit to index the rest.</li>
            <li>
              Payment failed: libraries keep syncing for 7 days, then stop until the card is fixed.
              Search keeps working.
            </li>
            <li>
              Cancelled: the paid plan runs to the end of the period, then the free plan applies.
              Nothing is deleted. Libraries over its limits stay searchable but do not sync.
            </li>
          </ul>
        </Section>
      </div>
    </>
  );
}
