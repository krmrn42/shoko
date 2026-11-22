import Link from "next/link";
import { BackLink, Notice, PageHeader, buttonClass } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listGroups, EVERYONE } from "@/lib/dashboard/groups";
import { addLibraryBlocker, allowedFrequencies, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { githubChoices } from "@/lib/github/link";
import { first } from "@/lib/oauth";
import { GithubLibraryForm } from "./github-library-form";

export const metadata = { title: "Add a GitHub repository" };

/**
 * D24: pick a repository after the GitHub authorization. Lists only what the person's own
 * GitHub user could see through installations of the Shoko app, as recorded by the
 * callback for this session (30 minutes).
 */
export default async function GithubLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ctx = await getDashboardContext("/app/libraries/new?source=github");
  const me = await requireMember(ctx);
  const header = (
    <>
      <BackLink href="/app/libraries/new?source=github" as={Link}>
        Add a library
      </BackLink>
      <PageHeader
        title="Add a GitHub repository"
        description="Repositories your GitHub account can see through the Shoko GitHub App. Read-only."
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
  const flow = first(params.flow) ?? "";
  const [choices, blocker, plan, groups] = await Promise.all([
    githubChoices(ctx, flow),
    addLibraryBlocker(ctx.db, ctx.actor.organizationId),
    planFor(ctx.db, ctx.actor.organizationId),
    listGroups(ctx),
  ]);
  if (!choices) {
    return (
      <>
        {header}
        <Notice title="That GitHub authorization is not valid any more.">
          <a href="/api/github/authorize" className={buttonClass("primary")}>
            Choose from installed
          </a>
        </Notice>
      </>
    );
  }
  if (blocker) {
    return (
      <>
        {header}
        <Notice title={blocker} />
      </>
    );
  }
  const usable = choices.installations.filter((i) => !i.suspended && i.repositories.length > 0);
  if (usable.length === 0) {
    return (
      <>
        {header}
        <Notice
          title={`Your GitHub account (${choices.githubLogin}) cannot see any repository through the Shoko GitHub App.`}
        >
          Install it on the account or organization that owns the repository and select the
          repository, or ask an owner of that organization to.{" "}
          <a href="/api/github/install" className="underline">
            Install the Shoko GitHub App
          </a>
        </Notice>
      </>
    );
  }
  const hinted = usable.some((i) => i.id === choices.installationHint)
    ? choices.installationHint
    : null;
  return (
    <>
      {header}
      <GithubLibraryForm
        flow={flow}
        githubLogin={choices.githubLogin}
        installations={usable.map((i) => ({
          id: String(i.id),
          account: i.account.login,
          truncated: i.truncated,
          repositories: i.repositories.map((r) => ({
            id: String(r.id),
            fullName: r.fullName,
            private: r.private,
            defaultBranch: r.defaultBranch,
          })),
        }))}
        initialInstallation={hinted ? String(hinted) : String(usable[0]!.id)}
        frequencies={[...allowedFrequencies(plan)]}
        plan={plan}
        groups={groups.filter((g) => g.name !== EVERYONE).map((g) => ({ id: g.id, name: g.name }))}
      />
    </>
  );
}
