import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BackLink,
  Badge,
  Facts,
  List,
  ListItem,
  Notice,
  PageHeader,
  Section,
  TBody,
  THead,
  Table,
  Td,
  Th,
  Tr,
} from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { getAgent } from "@/lib/dashboard/agents";
import { groupsOf, librariesReadableBy, listGroups } from "@/lib/dashboard/groups";
import { requireMember } from "@/lib/dashboard/roles";
import { formatDate, formatRelative } from "@/lib/format";
import { ActionButton } from "../../_components/action";
import { InlineSelectForm } from "../../_components/forms";
import { LibraryStatus } from "../../_components/status";
import {
  addAgentToGroupAction,
  createKeyAction,
  deleteAgentAction,
  removeAgentFromGroupAction,
  revokeKeyAction,
  setAgentStatusAction,
} from "../actions";
import { NewKeyPanel } from "../agent-forms";

export const metadata = { title: "Agent" };

export default async function AgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const ctx = await getDashboardContext(`/app/agents/${id}`);
  const me = await requireMember(ctx);
  const detail = await getAgent(ctx, id);
  if (!detail) notFound();
  const { agent, keys } = detail;
  const canManage = me.can("agent.manage");
  const principal = { type: "agent" as const, id };
  const [memberOf, readable, allGroups] = await Promise.all([
    groupsOf(ctx, principal),
    librariesReadableBy(ctx, principal),
    listGroups(ctx),
  ]);
  const inGroups = new Set(memberOf.map((g) => g.id));
  const active = agent.status === "active";

  return (
    <>
      <BackLink href="/app/agents" as={Link}>
        Agents
      </BackLink>
      <PageHeader
        title={agent.name}
        description={agent.description ?? "Agent identity"}
        actions={
          canManage ? (
            <ActionButton
              action={setAgentStatusAction.bind(null, id, active ? "disabled" : "active")}
              variant="secondary"
              confirm={
                active
                  ? {
                      title: `Disable ${agent.name}?`,
                      description: "All of its keys stop working at once. You can enable it again.",
                      confirmLabel: "Disable",
                    }
                  : undefined
              }
            >
              {active ? "Disable" : "Enable"}
            </ActionButton>
          ) : null
        }
      />

      <div className="space-y-12">
        {query.created ? (
          <Notice tone="success" title="Agent created.">
            Next, create a key for it below.
          </Notice>
        ) : null}

        <Facts
          items={[
            {
              label: "Status",
              value: active ? <Badge>Active</Badge> : <Badge variant="muted">Disabled</Badge>,
            },
            { label: "Created", value: formatDate(agent.createdAt) },
            { label: "Last used", value: formatRelative(agent.lastUsedAt) },
            { label: "Libraries it can read", value: readable.length },
          ]}
        />

        <Section
          id="keys"
          title="API keys"
          description="The agent sends a key as a bearer token. Shoko stores only a hash, so a lost key cannot be recovered: revoke it and create another."
        >
          {canManage ? (
            <NewKeyPanel
              action={createKeyAction.bind(null, id)}
              mcpUrl={ctx.config.mcp.resource}
              disabled={!active}
            />
          ) : null}
          {keys.length === 0 ? (
            <p className="text-sm text-muted">No keys yet.</p>
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>Key</Th>
                  <Th className="hidden sm:table-cell">Created</Th>
                  <Th className="hidden md:table-cell">Created by</Th>
                  <Th>Last used</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </Tr>
              </THead>
              <TBody>
                {keys.map((k) => (
                  <Tr key={k.id} className={k.revokedAt ? "text-muted" : undefined}>
                    <Td>
                      <span className="font-mono text-sm whitespace-nowrap">
                        {k.start}…{k.last4}
                      </span>
                      {k.name ? <span className="block text-xs text-muted">{k.name}</span> : null}
                    </Td>
                    <Td className="hidden whitespace-nowrap sm:table-cell">
                      {formatDate(k.createdAt)}
                    </Td>
                    <Td className="hidden md:table-cell">
                      {k.createdBy ? (
                        <>
                          {k.createdBy.name}
                          {k.createdBy.isMember ? null : (
                            <span className="block text-xs text-muted">No longer a member</span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted">Deleted account</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">{formatRelative(k.lastUsedAt)}</Td>
                    <Td className="text-right">
                      {k.revokedAt ? (
                        <Badge variant="muted">Revoked</Badge>
                      ) : canManage ? (
                        <ActionButton
                          action={revokeKeyAction.bind(null, k.id)}
                          variant="ghost"
                          size="sm"
                          aria-label={`Revoke key ${k.start}…${k.last4}`}
                          confirm={{
                            title: `Revoke ${k.start}…${k.last4}?`,
                            description:
                              "Anything using this key loses access at once. This cannot be undone.",
                            confirmLabel: "Revoke key",
                          }}
                        >
                          Revoke
                        </ActionButton>
                      ) : null}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </Section>

        <div className="grid gap-12 lg:grid-cols-2">
          <Section
            id="groups"
            title="Groups"
            description="The agent reads what these groups can read."
          >
            {memberOf.length === 0 ? (
              <p className="text-sm text-muted">In no groups, so it can read nothing yet.</p>
            ) : (
              <List>
                {memberOf.map((g) => (
                  <ListItem
                    key={g.id}
                    aside={
                      canManage ? (
                        <ActionButton
                          action={removeAgentFromGroupAction.bind(null, id, g.id)}
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove from ${g.name}`}
                        >
                          Remove
                        </ActionButton>
                      ) : null
                    }
                  >
                    <Link href={`/app/groups/${g.id}`} className="text-sm font-medium">
                      {g.name}
                    </Link>
                  </ListItem>
                ))}
              </List>
            )}
            {canManage ? (
              <InlineSelectForm
                action={addAgentToGroupAction.bind(null, id)}
                name="groupId"
                label="Add to a group"
                submitLabel="Add"
                options={allGroups
                  .filter((g) => !inGroups.has(g.id))
                  .map((g) => ({ value: g.id, label: g.name }))}
              />
            ) : null}
          </Section>

          <Section
            id="readable"
            title="Libraries it can read"
            description={active ? undefined : "None while the agent is disabled."}
          >
            {readable.length === 0 ? (
              <p className="text-sm text-muted">None.</p>
            ) : (
              <List>
                {readable.map((l) => (
                  <ListItem
                    key={l.id}
                    aside={<LibraryStatus status={l.status} activeRun={null} lastError={null} />}
                  >
                    <Link href={`/app/libraries/${l.id}`} className="text-sm font-medium">
                      {l.name}
                    </Link>
                  </ListItem>
                ))}
              </List>
            )}
          </Section>
        </div>

        {canManage ? (
          <Section
            id="delete"
            title="Delete agent"
            description="Its keys stop working and it leaves every group. This cannot be undone."
            className="border-t border-rule pt-10"
          >
            <ActionButton
              action={deleteAgentAction.bind(null, id)}
              variant="danger"
              confirm={{
                title: `Delete ${agent.name}?`,
                description: `${keys.filter((k) => !k.revokedAt).length} active keys stop working at once.`,
                confirmLabel: "Delete agent",
              }}
            >
              Delete agent
            </ActionButton>
          </Section>
        ) : null}
      </div>
    </>
  );
}
