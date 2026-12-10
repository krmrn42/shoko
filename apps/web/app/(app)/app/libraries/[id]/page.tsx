import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BackLink,
  Facts,
  List,
  ListItem,
  Notice,
  PageHeader,
  Section,
  TBody,
  buttonClass,
  THead,
  Table,
  Td,
  Th,
  Tr,
} from "@shoko/ui";
import { connectionStoppedMessage } from "@shoko/connectors";
import { getDashboardContext } from "@/lib/dashboard/server";
import { getLibrary, libraryGroups, readersOf, takesPastedKey } from "@/lib/dashboard/libraries";
import { libraryConnection } from "@/lib/connections/manage";
import { libraryInstallation } from "@/lib/github/link";
import { allowedFrequencies, planFor, volumeFacts } from "@/lib/dashboard/plan";
import { describeSourceConfig, sourceDefinition, sourceLabel } from "@/lib/dashboard/sources";
import { FREQUENCY_LABEL, formatBytes, formatDateTime, formatRelative } from "@/lib/format";
import { ActionButton } from "../../_components/action";
import { AutoRefresh } from "../../_components/auto-refresh";
import { LibraryStatus } from "../../_components/status";
import {
  deleteLibraryAction,
  grantGroupAction,
  renameLibraryAction,
  replaceCredentialAction,
  retryDeletionAction,
  revokeGroupAction,
  setFrequencyAction,
  syncNowAction,
} from "../actions";
import {
  CredentialForm,
  DeleteLibraryForm,
  FrequencyForm,
  GrantForm,
  RenameForm,
} from "./library-forms";

export const metadata = { title: "Library" };

const RUN_LABEL: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** D14a: a full sync reads the whole source; a delta only what changed. */
const KIND_LABEL: Record<string, string> = {
  full: "Full",
  delta: "Changes only",
};

export default async function LibraryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const ctx = await getDashboardContext(`/app/libraries/${id}`);
  const detail = await getLibrary(ctx, id).catch(() => null);
  if (!detail) notFound();
  const { library, runs, canManage, nextManualSyncAt } = detail;
  const def = sourceDefinition(library.sourceType);
  const deleting = library.status === "deleting";
  const busy =
    library.status === "pending" || library.status === "syncing" || deleting || !!library.activeRun;

  const [readers, groups, plan] = canManage
    ? await Promise.all([
        readersOf(ctx, id),
        libraryGroups(ctx, id),
        planFor(ctx.db, ctx.actor.organizationId),
      ])
    : [null, null, null];

  // D33, #374: a limit holds the library: each limit's number and the organization's use.
  const volume =
    canManage && library.status === "limit_reached"
      ? await volumeFacts(ctx.db, ctx.actor.organizationId)
      : [];

  // D24: which installation of the Shoko GitHub App this library reads through.
  const installation =
    library.githubInstallationId !== null
      ? await libraryInstallation(ctx, library.githubInstallationId)
      : null;

  // D25: the connection this library is read through. Owners and admins only: a member
  // who can read the library sees nothing about connections.
  const connection =
    library.connectionId !== null && canManage
      ? await libraryConnection(ctx, library.connectionId)
      : null;

  // The connection stopped (needs reconnecting, removed, suspended): no sync can read.
  // Said to everyone who reads the library; the connection itself only to those who manage.
  const stopped = library.stopped;
  const stoppedMessage = connection
    ? connectionStoppedMessage(connection.status, connection.providerLabel)
    : null;
  // One action repairs it: the same authorization, for the same account.
  const repairLabel =
    connection?.status === "needs_reauth"
      ? "Reconnect"
      : connection?.status === "removed"
        ? "Connect again"
        : null;

  const facts = [
    {
      label: "Status",
      value: (
        <LibraryStatus
          status={library.status}
          activeRun={library.activeRun}
          lastError={library.lastError}
        />
      ),
    },
    { label: "Documents", value: library.documentCount.toLocaleString("en") },
    { label: "Size", value: formatBytes(library.storedBytes) },
    ...volume,
    { label: "Sync", value: FREQUENCY_LABEL[library.syncFrequency] },
    { label: "Last synced", value: formatRelative(library.lastSyncedAt) },
    {
      label: "Next sync",
      value: deleting
        ? "—"
        : stopped
          ? "Stopped"
          : library.nextSyncAt
            ? formatRelative(library.nextSyncAt)
            : "After the first sync",
    },
    ...describeSourceConfig(library.sourceType, library.sourceConfig).map((c) => ({
      label: c.label,
      value: c.value,
      mono: true,
    })),
    // A library read through a connection has no token of its own (D25).
    ...(def?.credential && !library.connectionId
      ? [{ label: "Token", value: library.hasCredential ? "Saved, encrypted" : "None" }]
      : []),
    ...(connection
      ? [
          {
            label: "Access",
            value:
              connection.status === "removed"
                ? `${connection.providerLabel} connection ${connection.displayName}, removed from Shoko. Shoko holds no authorization for it. Connect the same account again to sync this library.`
                : connection.status === "needs_reauth"
                  ? `${connection.providerLabel} connection ${connection.displayName}, read-only. It needs reconnecting.`
                  : connection.status === "suspended"
                    ? `${connection.providerLabel} connection ${connection.displayName}, read-only. Suspended at ${connection.providerLabel}.`
                    : `${connection.providerLabel} connection ${connection.displayName}, read-only. Remove the connection from Add library to revoke.`,
          },
          {
            label: "Connected by",
            value: `${connection.connectedByName ?? "a former member"}${
              connection.connectedByExternalLogin
                ? ` as ${connection.connectedByExternalLogin}`
                : ""
            }${
              connection.connectedByName && !connection.connectedByStillMember
                ? " (no longer a member)"
                : ""
            }, ${formatDateTime(connection.connectedAt)}`,
          },
        ]
      : []),
    ...(installation
      ? [
          {
            label: "Access",
            value: `Shoko GitHub App on ${installation.accountLogin}, read-only${
              installation.removedAt
                ? " (uninstalled)"
                : installation.suspendedAt
                  ? " (suspended)"
                  : ""
            }. No token stored; uninstall the app on GitHub to revoke.`,
          },
          {
            label: "Linked by",
            value: `${installation.linkedByName ?? "a former member"} as ${installation.linkedByGithubLogin} on GitHub${
              installation.linkedByName && !installation.linkedByStillMember
                ? " (no longer a member)"
                : ""
            }, ${formatDateTime(installation.linkedAt)}`,
          },
        ]
      : []),
  ];

  return (
    <>
      <AutoRefresh active={busy} />
      <BackLink href="/app/libraries" as={Link}>
        Libraries
      </BackLink>
      <PageHeader
        title={library.name}
        description={sourceLabel(library.sourceType)}
        actions={
          canManage && !deleting ? (
            <div className="flex flex-col items-end gap-1">
              <ActionButton
                action={syncNowAction.bind(null, id)}
                variant="primary"
                pendingLabel="Queueing"
                disabled={!!library.activeRun || !!nextManualSyncAt || stopped}
              >
                Sync now
              </ActionButton>
              {stopped ? (
                <p className="text-xs text-muted">
                  {connection?.status === "needs_reauth"
                    ? "Reconnect first"
                    : "Its connection stopped"}
                </p>
              ) : nextManualSyncAt && !library.activeRun ? (
                <p className="text-xs text-muted">
                  Next manual sync from {nextManualSyncAt.toISOString().slice(11, 16)} UTC
                </p>
              ) : null}
            </div>
          ) : null
        }
      />

      <div className="space-y-12">
        {/* Until the first sync is done: after it, the status says how it went. */}
        {query.created && !library.lastSyncedAt ? (
          library.lastError ? null : (
            <Notice tone="success" title="Library added.">
              The first sync is queued. This page updates by itself.
            </Notice>
          )
        ) : null}
        {deleting ? (
          <Notice title="Being deleted.">
            <p>Agents can no longer see this library. Its index is being removed.</p>
            {canManage ? (
              <div className="mt-3">
                <ActionButton action={retryDeletionAction.bind(null, id)} size="sm">
                  Retry deletion
                </ActionButton>
              </div>
            ) : null}
          </Notice>
        ) : library.status === "limit_reached" && library.lastError && !stoppedMessage ? (
          // D33: not an error. The library is searchable and syncs; a limit held part of it.
          // One paragraph per limit (the worker's message), in body text.
          <Notice title="A limit left documents out of this sync.">
            {library.lastError.split("\n\n").map((paragraph) => (
              <p key={paragraph} className="mt-2 first:mt-0">
                {paragraph}
              </p>
            ))}
          </Notice>
        ) : library.lastError || stoppedMessage ? (
          // A stopped connection is said here even before a sync ran into it.
          <Notice tone="error" title={library.lastError ?? stoppedMessage}>
            {repairLabel && connection?.configured ? (
              <p className="mt-3">
                <a
                  href={`/api/connections/${connection.provider}/start?connection=${connection.id}`}
                  className={buttonClass("primary")}
                >
                  {repairLabel}
                </a>
              </p>
            ) : null}
          </Notice>
        ) : null}

        <Facts items={facts} />

        <Section
          id="syncs"
          title="Recent syncs"
          description={
            busy && !deleting ? "Updates every few seconds while a sync runs." : undefined
          }
        >
          {runs.length === 0 ? (
            <p className="text-sm text-muted">
              {library.status === "pending" && !library.lastError
                ? "No syncs have run yet. The first one is queued."
                : "No syncs yet."}
            </p>
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>Started</Th>
                  <Th>Result</Th>
                  <Th className="hidden sm:table-cell">Kind</Th>
                  {/* On a phone the three counts share one column, so the table fits. */}
                  <Th className="text-right sm:hidden">Changes</Th>
                  <Th className="hidden text-right sm:table-cell">Added</Th>
                  <Th className="hidden text-right sm:table-cell">Changed</Th>
                  <Th className="hidden text-right sm:table-cell">Removed</Th>
                  <Th className="hidden text-right md:table-cell">Skipped</Th>
                </Tr>
              </THead>
              <TBody>
                {runs.map((r) => (
                  <Tr key={r.id}>
                    <Td className="sm:whitespace-nowrap">
                      {formatDateTime(r.startedAt ?? r.createdAt)}
                    </Td>
                    <Td>
                      <span className={r.status === "failed" ? "font-semibold" : undefined}>
                        {RUN_LABEL[r.status] ?? r.status}
                      </span>
                      {r.error ? (
                        <span className="block text-xs text-muted">
                          {/* The same text is the notice at the top: not repeated in a
                              narrow column, where it made a very tall row on a phone. */}
                          {r.error === library.lastError ? "See the message above." : r.error}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="hidden sm:table-cell">
                      {KIND_LABEL[r.kind] ?? r.kind}
                      <span className="block text-xs capitalize text-muted">{r.trigger}</span>
                    </Td>
                    <Td className="text-right text-xs tabular-nums sm:hidden">
                      <span className="block whitespace-nowrap">{r.documentsAdded} added</span>
                      <span className="block whitespace-nowrap">{r.documentsUpdated} changed</span>
                      <span className="block whitespace-nowrap">{r.documentsDeleted} removed</span>
                    </Td>
                    <Td className="hidden text-right tabular-nums sm:table-cell">
                      {r.documentsAdded}
                    </Td>
                    <Td className="hidden text-right tabular-nums sm:table-cell">
                      {r.documentsUpdated}
                    </Td>
                    <Td className="hidden text-right tabular-nums sm:table-cell">
                      {r.documentsDeleted}
                    </Td>
                    <Td className="hidden text-right tabular-nums md:table-cell">
                      {r.documentsSkipped}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Section>

        {canManage && readers && groups && !deleting ? (
          <>
            <Section
              id="access"
              title="Who can read it"
              description="Owners and admins read every library. Everyone else reads it through a group."
            >
              <div className="grid gap-10 lg:grid-cols-2">
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold">Groups with access</h3>
                  {groups.granted.length === 0 ? (
                    <p className="text-sm text-muted">
                      No groups yet. Only owners and admins can read it.
                    </p>
                  ) : (
                    <List>
                      {groups.granted.map((g) => (
                        <ListItem
                          key={g.id}
                          aside={
                            <ActionButton
                              action={revokeGroupAction.bind(null, id, g.id)}
                              variant="ghost"
                              size="sm"
                              confirm={{
                                title: `Remove ${g.name}'s access?`,
                                description: `People and agents in ${g.name} stop reading ${library.name} at once, unless another group gives them access.`,
                                confirmLabel: "Remove access",
                              }}
                            >
                              Remove
                            </ActionButton>
                          }
                        >
                          <Link href={`/app/groups/${g.id}`} className="text-sm font-medium">
                            {g.name}
                          </Link>
                        </ListItem>
                      ))}
                    </List>
                  )}
                  <GrantForm action={grantGroupAction.bind(null, id)} groups={groups.available} />
                  {groups.available.length === 0 && groups.granted.length === 0 ? (
                    <p className="text-sm">
                      <Link href="/app/groups">Create a group</Link> to share it.
                    </p>
                  ) : null}
                </div>
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold">
                    People and agents who can read it (
                    {readers.people.length + readers.agents.length})
                  </h3>
                  <List>
                    {readers.people.map((p) => (
                      <ListItem
                        key={p.userId}
                        aside={
                          <span className="text-xs text-muted">
                            {p.byRole ? "Owner or admin" : `Through ${p.through.join(", ")}`}
                          </span>
                        }
                      >
                        <span className="block text-sm font-medium">{p.name}</span>
                        <span className="block text-xs text-muted">{p.email}</span>
                      </ListItem>
                    ))}
                    {readers.agents.map((a) => (
                      <ListItem
                        key={a.id}
                        aside={
                          <span className="text-xs text-muted">Through {a.through.join(", ")}</span>
                        }
                      >
                        <Link href={`/app/agents/${a.id}`} className="block text-sm font-medium">
                          {a.name}
                        </Link>
                        <span className="block text-xs text-muted">Agent</span>
                      </ListItem>
                    ))}
                  </List>
                </div>
              </div>
            </Section>

            <Section id="settings" title="Settings">
              <div className="max-w-form space-y-8">
                <RenameForm action={renameLibraryAction.bind(null, id)} name={library.name} />
                <FrequencyForm
                  action={setFrequencyAction.bind(null, id)}
                  current={library.syncFrequency}
                  allowed={[...allowedFrequencies(plan ?? "free")]}
                  free={plan !== "paid"}
                />
                {def?.credential &&
                !library.connectionId &&
                takesPastedKey(ctx, library.sourceType) ? (
                  <CredentialForm
                    action={replaceCredentialAction.bind(null, id)}
                    label={def.credential.label}
                    help={def.credential.help}
                  />
                ) : null}
              </div>
            </Section>

            <Section
              id="delete"
              title="Delete library"
              description="Agents stop seeing it at once. Its index and stored text are removed. This cannot be undone; the source itself is not touched."
              className="border-t border-rule pt-10"
            >
              <DeleteLibraryForm action={deleteLibraryAction.bind(null, id)} name={library.name} />
            </Section>
          </>
        ) : null}
      </div>
    </>
  );
}
