import Link from "next/link";
import { Facts, Meter, Notice, Section, TBody, THead, Table, Td, Th, Tr } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { NOT_ON_SALE, billingSummary, confirmCheckout } from "@/lib/dashboard/billing";
import { formatResetDay } from "@shoko/billing";
import { FREE_LIBRARY_CREATIONS_PER_DAY } from "@shoko/billing/units";
import { FREE_PERSON_DAILY_EMBED_BYTES } from "@shoko/config/free-embedding";
import { FREQUENCY_LABEL, formatBytes, formatCents, formatDate } from "@/lib/format";
import { AutoRefresh } from "../../_components/auto-refresh";
import { PortalButton, UpgradeButton } from "./billing-forms";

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
  const price = formatCents(b.teamPriceCents);
  const team = b.volume.plan === "team" ? b.volume : null;
  // #381: Team's terms are quoted to a team that pays, or once paid plans are on sale; until
  // then the public pricing page still quotes D5, and nothing can be bought.
  const quoteTeam = !free || b.canBuy;
  // "At a limit" lists only what can happen to this organization: a free one that never paid
  // is told about the free allowance alone (#477 review, F2).
  const paidRows = !free || b.canBuy || Boolean(row?.stripeCustomerId);
  const PAYMENT_TERMS =
    "Cancelling keeps the Team plan to the end of the month paid for; nothing is refunded or prorated.";

  return (
    <>
      <p className="mb-10 max-w-prose text-sm text-muted">
        {quoteTeam ? `Team is ${price} a month for one team, paid in advance. ` : null}Searches are
        not metered.
      </p>
      <AutoRefresh active={waitingForStripe} />
      <div className="space-y-12">
        {checkout === "success" ? (
          <Notice
            tone={free ? "info" : "success"}
            title={
              free
                ? "Back from Stripe. The plan updates in a few seconds."
                : "You are on the Team plan."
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
                  ? "Team, payment failed"
                  : row?.cancelAtPeriodEnd && row.cancelAt
                    ? `Team until ${formatDate(row.cancelAt)}`
                    : "Team",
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
            ...(team
              ? [
                  {
                    label: "This billing period",
                    value: `${formatDate(team.updates.period.start)} to ${formatDate(team.updates.period.end)}`,
                  },
                  { label: "Price", value: `${price} a month, paid in advance` },
                ]
              : []),
          ]}
        />

        <Section
          id="plan"
          title={!free ? "Payment" : quoteTeam ? "Team plan" : "Paid plans"}
          description={
            !free
              ? !owner
                ? `The owner manages invoices, card and cancelling in Manage billing, on Stripe. ${PAYMENT_TERMS}`
                : !b.available
                  ? // #477 review, F3: billing is switched off here; the plan itself is unchanged.
                    "Manage billing is not available right now. The Team plan and its limits are unchanged."
                  : `Invoices, card and cancelling are in Manage billing, on Stripe. ${PAYMENT_TERMS}`
              : quoteTeam
                ? `${price} a month for one team, paid in advance: 1 GB of indexed text, 1 GB of updates a billing period, any number of libraries, hourly and 5-minute sync.`
                : undefined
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
          {!free ? null : !b.canBuy ? (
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
        ) : team ? (
          <Section
            id="limits"
            title="Team limits"
            description="For this organization. At a limit, nothing new is indexed. Search keeps working."
          >
            <div className="max-w-form space-y-6">
              <Meter
                label="Indexed text"
                value={team.stored.usedBytes}
                max={team.stored.limitBytes}
                detail={`${formatBytes(team.stored.usedBytes)} of ${formatBytes(team.stored.limitBytes)}`}
              />
              <Meter
                label="Updates this billing period"
                value={team.updates.usedBytes}
                max={team.updates.limitBytes}
                detail={`${formatBytes(team.updates.usedBytes)} of ${formatBytes(team.updates.limitBytes)}, resets on ${formatResetDay(team.updates.period.end)}`}
              />
              <p className="text-sm text-muted">
                Updates are changed documents, and new text that replaces text deleted this billing
                period, such as renamed or moved files or a library deleted and added back.
              </p>
            </div>
          </Section>
        ) : null}

        <Section id="by-library" title="By library">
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
                </Tr>
              </THead>
              <TBody>
                {b.libraries.map((l) => (
                  <Tr key={l.id}>
                    <Td>
                      <Link href={`/app/libraries/${l.id}`} className="font-medium">
                        {l.name}
                      </Link>
                    </Td>
                    <Td className="hidden sm:table-cell">{FREQUENCY_LABEL[l.frequency]}</Td>
                    <Td className="text-right whitespace-nowrap tabular-nums">
                      {formatBytes(l.storedBytes)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Section>

        <Section id="at-limits" title="At a limit">
          <ul className="max-w-prose list-disc space-y-2 pl-5 text-sm">
            {free ? (
              <li>
                Free allowance full: syncs keep applying deletions and changes that fit, nothing new
                is added, and the library shows Limit reached. What is indexed stays searchable.
              </li>
            ) : null}
            {quoteTeam ? (
              <>
                <li>
                  Team's 1 GB of indexed text full: syncs keep applying deletions and changes that
                  fit, nothing new is added, and the library shows Limit reached. What is indexed
                  stays searchable. Delete a library, or narrow one, to make room.
                </li>
                <li>
                  Team's 1 GB of updates used up: changed documents keep their indexed version,
                  searchable, until the limit resets at the start of the next billing period.
                </li>
              </>
            ) : null}
            {paidRows ? (
              <>
                <li>
                  Payment failed: libraries keep syncing for 7 days, then stop until the card is
                  fixed. Search keeps working.
                </li>
                <li>
                  Not paid in the end: when Stripe gives up and the Team plan ends, the owners get
                  an email. Libraries over the free plan stop being searchable 14 days after the
                  failed payment and are deleted after 30.
                  {/* #350: no upgrade is offered while paid plans are not on sale. */}
                  {b.canBuy ? " Upgrade again before then to keep them." : null}
                </li>
                <li>
                  Cancelled: the Team plan runs to the end of the month paid for, then the free plan
                  applies.{" "}
                  {b.cancelledSchedule
                    ? `Libraries over the free plan stay searchable for ${b.cancelledSchedule.searchableDays} days, then stop being searchable and are deleted, after an email to the owners.`
                    : "Nothing is deleted."}{" "}
                  Only the {b.limits.maxLibraries} oldest libraries keep syncing, and nothing new is
                  added while they hold more than {formatBytes(b.limits.maxStoredBytes)}.
                </li>
              </>
            ) : null}
          </ul>
        </Section>
      </div>
    </>
  );
}
