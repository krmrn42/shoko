import Link from "next/link";
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  TBody,
  THead,
  Table,
  Td,
  Th,
  Tr,
  buttonClass,
} from "@shoko/ui";
import { effectiveFrequency, FREE_TIER, freePoolUsage } from "@shoko/billing";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listLibraries } from "@/lib/dashboard/libraries";
import { addLibraryBlocker, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { sourceShortLabel } from "@/lib/dashboard/sources";
import { first } from "@/lib/oauth";
import { providersOf, repairedText } from "@/lib/connections/flow";
import { repairedConnection } from "@/lib/connections/manage";
import { FREQUENCY_LABEL, formatBytes, formatRelative } from "@/lib/format";
import { AutoRefresh } from "../_components/auto-refresh";
import { ClearQuery } from "../_components/clear-query";
import { LibraryStatus } from "../_components/status";

export const metadata = { title: "Libraries" };

export default async function LibrariesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ctx = await getDashboardContext("/app/libraries");
  const me = await requireMember(ctx);
  const [libraries, plan, usage, blocker] = await Promise.all([
    listLibraries(ctx),
    planFor(ctx.db, ctx.actor.organizationId),
    // The free allowance is shared by the creator's free organizations (H2).
    freePoolUsage(ctx.db, ctx.actor.organizationId),
    addLibraryBlocker(ctx.db, ctx.actor.organizationId),
  ]);
  const canManage = me.can("library.manage");
  // D25, issue #29: an authorization that repaired a connection ends here, where its
  // libraries are. The URL names the flow; the notice shows only when that flow, of this
  // person and session, did repair a connection, and its names come from the database.
  const reconnectedFlow = first(params.reconnected);
  const reconnected = reconnectedFlow ? await repairedConnection(ctx, reconnectedFlow) : null;
  const providers = providersOf(ctx);
  /** The one action that makes a stopped library sync again, for owners and admins. */
  const repair = (l: (typeof libraries)[number]) => {
    const connection = l.connection;
    if (!connection || !providers.has(connection.provider)) return null;
    const label =
      connection.status === "needs_reauth"
        ? "Reconnect"
        : connection.status === "removed"
          ? "Connect again"
          : null;
    return label
      ? {
          label,
          href: `/api/connections/${connection.provider}/start?connection=${connection.id}`,
        }
      : null;
  };
  // Only a count from the URL, shown as a number.
  const added = /^\d{1,3}$/.test(first(params.added) ?? "") ? Number(first(params.added)) : 0;
  const busy = libraries.some(
    (l) =>
      l.status === "pending" || l.status === "syncing" || l.status === "deleting" || l.activeRun,
  );

  const add = canManage ? (
    blocker ? (
      <Button variant="primary" disabled title={blocker}>
        Add library
      </Button>
    ) : (
      <Link href="/app/libraries/new" className={buttonClass("primary")}>
        Add library
      </Link>
    )
  ) : null;

  return (
    <>
      <AutoRefresh active={busy} />
      <PageHeader
        title="Libraries"
        description="Each library is one source your agents can search. Read-only."
        actions={libraries.length > 0 ? add : null}
      />

      <div className="space-y-6">
        {reconnected ? (
          <>
            <Notice
              tone="success"
              title={`Reconnected to ${reconnected.providerLabel}: ${reconnected.displayName}.`}
            >
              {repairedText(reconnected.libraries)}
              {blocker ? null : (
                <>
                  {" "}
                  <a
                    href={`/api/connections/${reconnected.provider}/start?connection=${reconnected.id}`}
                  >
                    Add more from it
                  </a>
                  .
                </>
              )}
            </Notice>
            <ClearQuery names={["reconnected"]} />
          </>
        ) : null}
        {added > 0 ? (
          <Notice tone="success" title={`${added} libraries added.`}>
            Their first syncs are queued. This page updates by itself.
          </Notice>
        ) : null}
        {params.deleted ? (
          <Notice tone="success" title="Library deleted.">
            Agents can no longer see it. Its index is being removed.
          </Notice>
        ) : null}
        {canManage && blocker && libraries.length > 0 ? (
          <Notice title={blocker}>
            <Link href="/app/settings/billing">See usage</Link>
          </Notice>
        ) : null}

        {libraries.length === 0 ? (
          canManage ? (
            <EmptyState
              title="No libraries yet"
              description="Add a GitHub repository, or your Notion, Linear, Jira or Confluence."
              action={add}
            />
          ) : (
            <EmptyState
              title="Nothing shared with you yet"
              description="Ask an owner or admin to add you to a group that can read a library."
            />
          )
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Name</Th>
                <Th className="hidden sm:table-cell">Source</Th>
                <Th>Status</Th>
                <Th className="text-right">Size</Th>
                <Th className="hidden md:table-cell">Last synced</Th>
                <Th className="hidden lg:table-cell">Next sync</Th>
              </Tr>
            </THead>
            <TBody>
              {libraries.map((l) => (
                <Tr key={l.id}>
                  <Td className="min-w-24">
                    <Link href={`/app/libraries/${l.id}`} className="font-medium">
                      {l.name}
                    </Link>
                    <span className="block text-xs text-muted sm:hidden">
                      {sourceShortLabel(l.sourceType)}
                    </span>
                    {l.lastError ? (
                      <span className="mt-1 block max-w-prose text-xs font-semibold">
                        {l.lastError}
                      </span>
                    ) : null}
                    {repair(l) ? (
                      <a
                        href={repair(l)!.href}
                        className={`${buttonClass("secondary", "sm")} mt-2`}
                        aria-label={`${repair(l)!.label}: the connection of ${l.name}`}
                      >
                        {repair(l)!.label}
                      </a>
                    ) : null}
                  </Td>
                  <Td className="hidden sm:table-cell">{sourceShortLabel(l.sourceType)}</Td>
                  <Td>
                    <LibraryStatus
                      status={l.status}
                      activeRun={l.activeRun}
                      lastError={l.lastError}
                    />
                  </Td>
                  <Td className="text-right whitespace-nowrap tabular-nums">
                    {formatBytes(l.storedBytes)}
                  </Td>
                  <Td className="hidden whitespace-nowrap md:table-cell">
                    {formatRelative(l.lastSyncedAt)}
                  </Td>
                  <Td className="hidden whitespace-nowrap lg:table-cell">
                    {l.status === "deleting"
                      ? "—"
                      : l.stopped
                        ? "Stopped"
                        : l.nextSyncAt
                          ? formatRelative(l.nextSyncAt)
                          : FREQUENCY_LABEL[effectiveFrequency(plan === "paid", l.syncFrequency)]}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}

        {libraries.length > 0 && plan === "free" ? (
          <p className="text-sm text-muted">
            Free plan: {usage.libraries} of {FREE_TIER.maxLibraries} libraries,{" "}
            {formatBytes(usage.storedBytes)} of {formatBytes(FREE_TIER.maxStoredBytes)} used.
          </p>
        ) : null}
      </div>
    </>
  );
}
