import Link from "next/link";
import { BackLink, Notice, PageHeader } from "@shoko/ui";
import { connectionChoices, reconnectedText } from "@/lib/connections/flow";
import { addLibraryBlocker, allowedFrequencies, libraryRoom, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { getDashboardContext } from "@/lib/dashboard/server";
import { first } from "@/lib/oauth";
import { ClearQuery } from "../../../_components/clear-query";
import { ConnectionResourcesForm } from "./connection-resources-form";

export const metadata = { title: "Add libraries" };

/**
 * D25, issue #30: tick what to index after an authorization. Lists only what the
 * authorization showed, as the callback recorded it for this person, session and
 * organization (30 minutes). The minimal screen that drives the generic flow; the full
 * checklist (select all, filter, per-provider wording) is issue #29.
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
  return (
    <>
      {back}
      <PageHeader
        title={`Add from ${choices.connection.displayName}`}
        description={`Connected to ${choices.provider.label}. Tick what your agents should search. Each becomes a library. Read-only.`}
      />
      {first(params.reconnected) ? (
        <>
          <Notice
            className="mb-8"
            tone="success"
            title={`Reconnected to ${choices.connection.displayName}.`}
          >
            {/* At the plan's limit nothing can be added below, so it does not say so. */}
            {reconnectedText({ canAdd: !blocker && choices.resources.some((r) => !r.added) })}{" "}
            <Link href="/app/libraries">Back to your libraries</Link>.
          </Notice>
          <ClearQuery names={["reconnected"]} />
        </>
      ) : null}
      {blocker ? (
        <Notice title={blocker}>
          <Link href="/app/libraries">Go to libraries</Link> or{" "}
          <Link href="/app/billing">see usage</Link>.
        </Notice>
      ) : choices.resources.length === 0 ? (
        <Notice
          title={`${choices.provider.label} shows nothing to index for ${choices.connection.displayName}.`}
        />
      ) : (
        <ConnectionResourcesForm
          flow={flow}
          resources={choices.resources}
          frequencies={[...allowedFrequencies(plan)]}
          plan={plan}
          room={room}
        />
      )}
    </>
  );
}
