import Link from "next/link";
import { BackLink, Notice, PageHeader, buttonClass } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { addLibraryBlocker, allowedFrequencies, libraryRoom, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { addedRepositories, githubChoices } from "@/lib/github/link";
import { first } from "@/lib/oauth";
import { GithubRepositoriesForm } from "./github-repositories-form";

export const metadata = { title: "Add GitHub repositories" };

/**
 * D24, D25: tick repositories after the GitHub authorization. Lists only what the person's
 * own GitHub user could see through installations of the Shoko app, as recorded by the
 * callback for this session (30 minutes), one group per GitHub account, the one they just
 * came back from first.
 */
export default async function GithubLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ctx = await getDashboardContext("/app/libraries/new");
  const me = await requireMember(ctx);
  const header = (
    <>
      <BackLink href="/app/libraries/new" as={Link}>
        Add a library
      </BackLink>
      <PageHeader
        title="Add GitHub repositories"
        description="Tick the repositories your agents should search. Each becomes a library. Read-only."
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
  const [choices, blocker, plan, room, added] = await Promise.all([
    githubChoices(ctx, flow),
    addLibraryBlocker(ctx.db, ctx.actor.organizationId),
    planFor(ctx.db, ctx.actor.organizationId),
    libraryRoom(ctx.db, ctx.actor.organizationId),
    addedRepositories(ctx),
  ]);
  if (!choices) {
    return (
      <>
        {header}
        <Notice title="That GitHub authorization is not valid any more.">
          <p>It lasts 30 minutes, in the browser and organization that started it.</p>
          <p className="mt-3">
            <a href="/api/github/authorize" className={buttonClass("primary")}>
              Authorize on GitHub again
            </a>
          </p>
        </Notice>
      </>
    );
  }
  const change = (
    <a href="/api/github/install" className="text-fg underline">
      Install the app or change its repositories on GitHub
    </a>
  );
  // The account the person just came back from (an untrusted hint, only for the order).
  const installations = choices.installations
    .filter((i) => !i.suspended && i.repositories.length > 0)
    .sort(
      (a, b) =>
        Number(b.id === choices.installationHint) - Number(a.id === choices.installationHint) ||
        a.account.login.localeCompare(b.account.login),
    );
  const suspended = choices.installations.filter((i) => i.suspended);
  if (installations.length === 0) {
    return (
      <>
        {header}
        <Notice
          title={`Your GitHub account (${choices.githubLogin}) cannot see any repository through the Shoko GitHub App.`}
        >
          <p>
            Install it on the account or organization that owns the repositories and select them, or
            ask an owner of that organization to. {change}.
          </p>
        </Notice>
      </>
    );
  }
  return (
    <>
      {header}
      {blocker ? <Notice className="mb-8" title={blocker} /> : null}
      <GithubRepositoriesForm
        flow={flow}
        githubLogin={choices.githubLogin}
        installations={installations.map((i) => ({
          id: String(i.id),
          account: i.account.login,
          truncated: i.truncated,
          repositories: i.repositories.map((r) => {
            const existing = added.get(String(r.id));
            return {
              id: String(r.id),
              fullName: r.fullName,
              private: r.private,
              archived: r.archived,
              added: existing ? (existing.deleting ? "deleting" : existing.libraryId) : null,
            };
          }),
        }))}
        suspended={suspended.map((i) => i.account.login)}
        frequencies={[...allowedFrequencies(plan)]}
        plan={plan}
        room={blocker ? 0 : room}
      />
    </>
  );
}
