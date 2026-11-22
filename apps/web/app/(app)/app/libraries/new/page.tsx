import Link from "next/link";
import { SOURCES } from "@shoko/connectors";
import { BackLink, Notice, PageHeader } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listGroups, EVERYONE } from "@/lib/dashboard/groups";
import { addLibraryBlocker, allowedFrequencies, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { first } from "@/lib/oauth";
import { GITHUB_LINK_MESSAGES } from "@/lib/github/link";
import { AddLibraryForm } from "./add-library-form";

export const metadata = { title: "Add library" };

export default async function NewLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ctx = await getDashboardContext("/app/libraries/new");
  const me = await requireMember(ctx);
  const header = (
    <>
      <BackLink href="/app/libraries" as={Link}>
        Libraries
      </BackLink>
      <PageHeader
        title="Add a library"
        description="Pick a source, say what to read, and Shoko starts indexing. Read-only: Shoko never writes to your source."
      />
    </>
  );

  if (!me.can("library.manage")) {
    return (
      <>
        {header}
        <Notice title="Only owners and admins can add libraries." />
      </>
    );
  }

  const [blocker, plan, groups] = await Promise.all([
    addLibraryBlocker(ctx.db, ctx.actor.organizationId),
    planFor(ctx.db, ctx.actor.organizationId),
    listGroups(ctx),
  ]);

  if (blocker) {
    return (
      <>
        {header}
        <Notice title={blocker}>
          <Link href="/app/libraries">Go to libraries</Link> or{" "}
          <Link href="/app/billing">see usage</Link>.
        </Notice>
      </>
    );
  }

  return (
    <>
      {header}
      <AddLibraryForm
        sources={SOURCES}
        initialSource={first(params.source) ?? null}
        frequencies={[...allowedFrequencies(plan)]}
        plan={plan}
        groups={groups.filter((g) => g.name !== EVERYONE).map((g) => ({ id: g.id, name: g.name }))}
        githubApp={{
          available: Boolean(ctx.config.githubApp.user),
          error: githubError(first(params.github_error)),
        }}
      />
    </>
  );
}

/** Only fixed messages, chosen by code: nothing from the URL is shown as text. */
function githubError(code: string | undefined): string | null {
  if (!code || !Object.hasOwn(GITHUB_LINK_MESSAGES, code)) return null;
  return GITHUB_LINK_MESSAGES[code as keyof typeof GITHUB_LINK_MESSAGES];
}
