import Link from "next/link";
import { BackLink, Notice, PageHeader } from "@shoko/ui";
import { connectionChoices } from "@/lib/connections/flow";
import { addLibraryBlocker, allowedFrequencies, libraryRoom, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { getDashboardContext } from "@/lib/dashboard/server";
import { first } from "@/lib/oauth";
import { ConnectionResourcesForm } from "./connection-resources-form";

export const metadata = { title: "Add libraries" };

/**
 * D25, issues #30 and #29: tick what to index after an authorization. Lists only what the
 * authorization showed, as the callback recorded it for this person, session and
 * organization (30 minutes), in the provider's own words for what it lists.
 */
export default async function ConnectionLibrariesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ctx = await getDashboardContext("/app/libraries/new");
  const me = await requireMember(ctx);
  const back = (
    <BackLink href="/app/libraries/new" as={Link}>
      Add a library
    </BackLink>
  );
  if (!me.can("library.manage")) {
    return (
      <>
        {back}
        <PageHeader title="Add libraries" />
        <Notice title="Only owners and admins can add libraries." />
      </>
    );
  }
  const flow = first(params.flow) ?? "";
  const [choices, blocker, plan, room] = await Promise.all([
    connectionChoices(ctx, flow),
    addLibraryBlocker(ctx.db, ctx.actor.organizationId),
    planFor(ctx.db, ctx.actor.organizationId),
    libraryRoom(ctx.db, ctx.actor.organizationId),
  ]);
  if (!choices) {
    return (
      <>
        {back}
        <PageHeader title="Add libraries" />
        <Notice title="That authorization is not valid any more.">
          <p>
            It lasts 30 minutes, in the browser and organization that started it. Go back to Add a
            library and choose the source again.
          </p>
        </Notice>
      </>
    );
  }
  const { provider, connection, resources } = choices;
  const open = resources.filter((r) => !r.added).length;
  return (
    <>
      {back}
      <PageHeader
        title={`Add from ${connection.displayName}`}
        description={`Tick the ${provider.noun.many} your agents should search. Each becomes a library. Read-only.`}
      />
      <div className="space-y-8">
        <p className="text-sm">
          Connection:{" "}
          <Link href={`/app/libraries/new#connection-${connection.id}`}>
            {provider.label}: {connection.displayName}
          </Link>
          <span className="text-muted">. Connected.</span>
        </p>
        {blocker ? (
          <Notice title={blocker}>
            <Link href="/app/libraries">Go to libraries</Link> or{" "}
            <Link href="/app/settings/billing">see usage</Link>.
          </Notice>
        ) : resources.length === 0 ? (
          <Notice
            title={`${provider.label} shows no ${provider.noun.many} to index for ${connection.displayName}.`}
          >
            Give the account access to some at {provider.label}, then press Add libraries on the{" "}
            <Link href={`/app/libraries/new#connection-${connection.id}`}>connection</Link> again.
          </Notice>
        ) : open === 0 ? (
          <Notice
            title={`Every ${provider.noun.one} of ${connection.displayName} is already a library.`}
          >
            <Link href="/app/libraries">Go to libraries</Link>.
          </Notice>
        ) : (
          <ConnectionResourcesForm
            flow={flow}
            resources={resources}
            noun={provider.noun}
            account={connection.displayName}
            frequencies={[...allowedFrequencies(plan)]}
            plan={plan}
            room={room}
          />
        )}
      </div>
    </>
  );
}
