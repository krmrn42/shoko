import Link from "next/link";
import { Facts, Meter, PageHeader, Section, TBody, THead, Table, Td, Th, Tr } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { usageSummary } from "@/lib/dashboard/overview";
import { FREQUENCY_LABEL, formatBytes } from "@/lib/format";

export const metadata = { title: "Billing" };

const dollars = (cents: number) => `$${(cents / 100).toFixed(0)}`;

/** Read-only usage against the plan. Payment comes with Stripe in a later phase. */
export default async function BillingPage() {
  const ctx = await getDashboardContext("/app/billing");
  const { plan, usage, libraries, limits, prices } = await usageSummary(ctx);
  const free = plan === "free";

  return (
    <>
      <PageHeader
        title="Billing"
        description="You pay for the text Shoko stores, by how often it syncs. Searches are not metered."
      />
      <div className="space-y-12">
        <Facts
          items={[
            { label: "Plan", value: free ? "Free" : "Paid" },
            { label: "Stored text", value: formatBytes(usage.storedBytes) },
            { label: "Libraries", value: usage.libraries },
          ]}
        />

        {free ? (
          <Section
            id="limits"
            title="Free plan limits"
            description="Reaching a limit stops new content from being indexed. Search keeps working."
          >
            <div className="max-w-xl space-y-6">
              <Meter
                label="Stored text"
                value={usage.storedBytes}
                max={limits.maxStoredBytes}
                detail={`${formatBytes(usage.storedBytes)} of ${formatBytes(limits.maxStoredBytes)}`}
              />
              <Meter
                label="Libraries"
                value={usage.libraries}
                max={limits.maxLibraries}
                detail={`${usage.libraries} of ${limits.maxLibraries}`}
              />
              <p className="text-sm text-muted">Sync runs once a day on the free plan.</p>
            </div>
          </Section>
        ) : null}

        <Section id="by-library" title="By library">
          {libraries.length === 0 ? (
            <p className="text-sm text-muted">
              No libraries yet. <Link href="/app/libraries/new">Add one</Link>.
            </p>
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>Library</Th>
                  <Th className="hidden sm:table-cell">Sync</Th>
                  <Th className="text-right">Documents</Th>
                  <Th className="text-right">Stored</Th>
                </Tr>
              </THead>
              <TBody>
                {libraries.map((l) => (
                  <Tr key={l.id}>
                    <Td>
                      <Link href={`/app/libraries/${l.id}`} className="font-medium">
                        {l.name}
                      </Link>
                    </Td>
                    <Td className="hidden sm:table-cell">{FREQUENCY_LABEL[l.syncFrequency]}</Td>
                    <Td className="text-right tabular-nums">
                      {l.documentCount.toLocaleString("en")}
                    </Td>
                    <Td className="text-right whitespace-nowrap tabular-nums">
                      {formatBytes(l.storedBytes)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Section>

        <Section
          id="prices"
          title="Prices"
          description="Per GB of stored text, per month. $5 minimum on the paid plan."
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
                    <Td className="text-right tabular-nums">{dollars(prices[f])}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </div>
          {ctx.config.stripe ? null : (
            <p className="text-sm text-muted">
              The paid plan is not open yet. Everyone is on the free plan for now.
            </p>
          )}
        </Section>
      </div>
    </>
  );
}
