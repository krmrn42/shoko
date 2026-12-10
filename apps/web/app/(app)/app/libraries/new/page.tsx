import Link from "next/link";
import { SOURCES } from "@shoko/connectors";
import { BackLink, Notice, PageHeader } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listGroups, EVERYONE } from "@/lib/dashboard/groups";
import { takesPastedKey } from "@/lib/dashboard/libraries";
import { addLibraryBlocker, allowedFrequencies, planFor } from "@/lib/dashboard/plan";
import { requireMember } from "@/lib/dashboard/roles";
import { first } from "@/lib/oauth";
import { connectionErrorMessage, providersOf } from "@/lib/connections/flow";
import { listSourceConnections } from "@/lib/connections/manage";
import { formatDateTime } from "@/lib/format";
import { GITHUB_LINK_MESSAGES, linkedAccounts } from "@/lib/github/link";
import { AddLibraryForm } from "./add-library-form";
import { ClearQuery } from "../../_components/clear-query";
import { ConnectionsList } from "./connections-list";
import { ConnectorGallery, GALLERY_ORDER, type GalleryTile } from "./connector-gallery";

export const metadata = { title: "Add library" };

/**
 * D25: the connector gallery. GitHub goes straight to the Shoko GitHub App on GitHub;
 * Linear (issue #35) to its authorization when this server has a client for it, else to
 * the pasted-key form as before (production until Linear is switched on). Notion, Jira and Confluence still take a pasted token until their
 * authorization flows exist (issues #32 to #34), so their tiles open that form
 * (`?source=`) rather than doing nothing.
 */
export default async function NewLibraryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ctx = await getDashboardContext("/app/libraries/new");
  const me = await requireMember(ctx);
  // Only a source that takes a pasted token here has a form (never GitHub; Linear only
  // while this server has no Linear client, issue #35).
  const chosen = SOURCES.find(
    (s) => s.type === first(params.source) && takesPastedKey(ctx, s.type),
  );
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

  const error =
    githubError(first(params.github_error)) ??
    connectionErrorMessage(first(params.connection_error));
  const notice = error ? (
    <>
      {/* A cancelled authorization is the person's own choice, not a fault. */}
      <Notice tone={first(params.connection_error) === "denied" ? "info" : "error"} title={error} />
      <ClearQuery names={["connection_error", "github_error"]} />
    </>
  ) : null;
  // D25, issues #30 and #29: the organization's connections. Listed whatever the plan
  // says: repairing and removing are not adding a library. Always rendered (it shows
  // nothing when there is nothing), so what a removal did stays on the page.
  const connections = await listSourceConnections(ctx);
  const connectionsList = (canAdd: boolean) => (
    <ConnectionsList
      canAdd={canAdd}
      connections={connections.map((c) => ({
        id: c.id,
        provider: c.provider,
        providerLabel: c.providerLabel,
        displayName: c.displayName,
        title: c.title,
        status: c.status,
        connectedBy: `${c.connectedByName ?? "a former member"}${
          c.connectedByExternalLogin ? ` as ${c.connectedByExternalLogin}` : ""
        }${c.connectedByName && !c.connectedByStillMember ? " (no longer a member)" : ""}, ${formatDateTime(c.connectedAt)}`,
        libraries: c.libraryNames,
        configured: c.configured,
        otherClient: c.otherClient,
        revocable: c.revocable,
      }))}
    />
  );

  if (blocker) {
    // No tile: nothing can be added, and a new connection would be a grant Shoko cannot
    // use (`startConnection` refuses it too). What is connected stays manageable.
    return (
      <>
        {header}
        <div className="space-y-6">
          {notice}
          <Notice title={blocker}>
            <Link href="/app/libraries">Go to libraries</Link> or{" "}
            <Link href="/app/settings/billing">see usage</Link>.
          </Notice>
          {chosen ? null : connectionsList(false)}
        </div>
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
  // The providers connected by authorization that this server has a client for (Linear
  // once switched on; the fake one in the stack), one tile per source they read.
  const providerTiles = new Map(
    [...providersOf(ctx).values()].flatMap((provider) =>
      provider.sourceTypes.map((type): [string, GalleryTile] => {
        // Removed connections are not "connected": they are listed below to connect again.
        const connected = connections.filter(
          (c) => c.provider === provider.id && c.status !== "removed",
        );
        const known = SOURCES.find((s) => s.type === type);
        return [
          type,
          {
            source: known ?? {
              type,
              label: provider.label,
              summary: "Connected by authorization.",
              fields: [],
              credential: null,
            },
            href: `/api/connections/${provider.id}/start`,
            external: true,
            note:
              connected.length === 0
                ? "Connect by authorization"
                : `Connected: ${connected.map((c) => c.displayName).join(", ")}`,
          },
        ];
      }),
    ),
  );
  const tiles = GALLERY_ORDER.flatMap((type): GalleryTile[] => {
    const source = SOURCES.find((s) => s.type === type);
    if (!source) return [];
    const provider = providerTiles.get(type);
    if (provider) return [provider];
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
        {notice}
        <ConnectorGallery
          tiles={[
            ...tiles,
            ...[...providerTiles.values()].filter((t) => !GALLERY_ORDER.includes(t.source.type)),
          ]}
        />
        {connectionsList(true)}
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
