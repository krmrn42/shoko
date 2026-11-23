import Link from "next/link";
import { SOURCES } from "@shoko/connectors";
import { BackLink, Notice, PageHeader } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listGroups, EVERYONE } from "@/lib/dashboard/groups";
import { addLibraryBlocker, allowedFrequencies, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { first } from "@/lib/oauth";
import { GITHUB_LINK_MESSAGES, linkedAccounts } from "@/lib/github/link";
import { AddLibraryForm } from "./add-library-form";
import { ConnectorGallery, GALLERY_ORDER, type GalleryTile } from "./connector-gallery";

export const metadata = { title: "Add library" };

/**
 * D25: the connector gallery. GitHub goes straight to the Shoko GitHub App on GitHub. The
 * other four still take a pasted token until their authorization flows exist (issues #32
 * to #35), so their tiles open that form (`?source=`) rather than doing nothing.
 */
export default async function NewLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ctx = await getDashboardContext("/app/libraries/new");
  const me = await requireMember(ctx);
  const chosen = SOURCES.find((s) => s.type === first(params.source) && s.connect !== "github_app");
  const header = (
    <>
      {chosen ? (
        <BackLink href="/app/libraries/new" as={Link}>
          Add a library
        </BackLink>
      ) : (
        <BackLink href="/app/libraries" as={Link}>
          Libraries
        </BackLink>
      )}
      <PageHeader
        title={chosen ? `Add ${chosen.label}` : "Add a library"}
        description={
          chosen
            ? `${chosen.summary} Read-only: Shoko never writes to your source.`
            : "Choose where the content lives. Read-only: Shoko never writes to your source."
        }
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

  const [blocker, plan] = await Promise.all([
    addLibraryBlocker(ctx.db, ctx.actor.organizationId),
    planFor(ctx.db, ctx.actor.organizationId),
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

  if (chosen) {
    const groups = await listGroups(ctx);
    return (
      <>
        {header}
        <AddLibraryForm
          source={chosen}
          frequencies={[...allowedFrequencies(plan)]}
          plan={plan}
          groups={groups
            .filter((g) => g.name !== EVERYONE)
            .map((g) => ({ id: g.id, name: g.name }))}
        />
      </>
    );
  }

  const githubAvailable = Boolean(ctx.config.githubApp.user);
  const accounts = githubAvailable ? await linkedAccounts(ctx) : [];
  const error = githubError(first(params.github_error));
  const tiles = GALLERY_ORDER.flatMap((type): GalleryTile[] => {
    const source = SOURCES.find((s) => s.type === type);
    if (!source) return [];
    if (source.connect === "github_app") {
      // No dead tile: without the app this server cannot add GitHub at all.
      if (!githubAvailable) return [];
      return [
        {
          source,
          href: "/api/github/install",
          external: true,
          note:
            accounts.length === 0
              ? "Connect on GitHub"
              : `Connected: ${accounts.map((a) => a.accountLogin).join(", ")}`,
        },
      ];
    }
    return [
      {
        source,
        href: `/app/libraries/new?source=${source.type}`,
        external: false,
        note: "With an API token, for now",
      },
    ];
  });

  return (
    <>
      {header}
      <div className="space-y-6">
        {error ? <Notice tone="error" title={error} /> : null}
        <ConnectorGallery tiles={tiles} />
        {githubAvailable ? (
          <p className="max-w-prose text-sm text-muted">
            GitHub opens the Shoko GitHub App on GitHub: install it on an account, or change which
            repositories it can read, and GitHub brings you back here. If GitHub does not bring you
            back (it only does after an install or a change),{" "}
            <a href="/api/github/authorize" className="text-fg underline">
              continue to your repositories
            </a>
            .
          </p>
        ) : (
          <Notice title="This Shoko server is not set up for the Shoko GitHub App yet, so GitHub repositories cannot be added." />
        )}
      </div>
    </>
  );
}

/** Only fixed messages, chosen by code: nothing from the URL is shown as text. */
function githubError(code: string | undefined): string | null {
  if (!code || !Object.hasOwn(GITHUB_LINK_MESSAGES, code)) return null;
  return GITHUB_LINK_MESSAGES[code as keyof typeof GITHUB_LINK_MESSAGES];
}
