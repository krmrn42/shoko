import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, BackLink, List, ListItem, Notice, PageHeader, Section } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { EVERYONE, getGroupDetail } from "@/lib/dashboard/groups";
import { listMembers } from "@/lib/dashboard/members";
import { listAgents } from "@/lib/dashboard/agents";
import { listLibraries } from "@/lib/dashboard/libraries";
import { requireMember } from "@/lib/dashboard/roles";
import { ActionButton } from "../../_components/action";
import { InlineSelectForm, InlineTextForm } from "../../_components/forms";
import { LibraryStatus } from "../../_components/status";
import {
  addPrincipalAction,
  deleteGroupAction,
  grantAction,
  removePrincipalAction,
  renameGroupAction,
  revokeAction,
} from "../actions";

export const metadata = { title: "Group" };

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getDashboardContext(`/app/groups/${id}`);
  const me = await requireMember(ctx);
  const detail = await getGroupDetail(ctx, id);
  if (!detail) notFound();
  const { group, people, agents, libraries } = detail;
  const canManage = me.can("group.manage");
  const isEveryone = group.name === EVERYONE;

  const [members, allAgents, allLibraries] = canManage
    ? await Promise.all([listMembers(ctx), listAgents(ctx), listLibraries(ctx)])
    : [null, [], []];

  const inGroup = new Set([
    ...people.map((p) => `user:${p.userId}`),
    ...agents.map((a) => `agent:${a.id}`),
  ]);
  const principalOptions = [
    ...(members?.members ?? []).map((m) => ({
      value: `user:${m.userId}`,
      label: `${m.name} (${m.email})`,
      group: "People",
    })),
    ...allAgents.map((a) => ({ value: `agent:${a.id}`, label: a.name, group: "Agents" })),
  ].filter((o) => !inGroup.has(o.value));
  const granted = new Set(libraries.map((l) => l.id));
  const libraryOptions = allLibraries
    .filter((l) => !granted.has(l.id) && l.status !== "deleting")
    .map((l) => ({ value: l.id, label: l.name }));

  return (
    <>
      <BackLink href="/app/groups" as={Link}>
        Groups
      </BackLink>
      <PageHeader
        title={group.name}
        description={
          isEveryone
            ? "Every person in the organization. People who accept an invitation join it."
            : (group.description ?? "People and agents in this group read the libraries below.")
        }
      />

      <div className="space-y-12">
        <div className="grid gap-12 lg:grid-cols-2">
          <Section
            id="members"
            title={`Members (${people.length + agents.length})`}
            description="People and agents in this group."
          >
            {people.length + agents.length === 0 ? (
              <p className="text-sm text-muted">Nobody yet.</p>
            ) : (
              <List>
                {people.map((p) => (
                  <ListItem
                    key={p.userId}
                    aside={
                      canManage ? (
                        <ActionButton
                          action={removePrincipalAction.bind(null, id, "user", p.userId)}
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${p.name} from ${group.name}`}
                        >
                          Remove
                        </ActionButton>
                      ) : null
                    }
                  >
                    <span className="block text-sm font-medium">{p.name}</span>
                    <span className="block text-xs text-muted">{p.email}</span>
                  </ListItem>
                ))}
                {agents.map((a) => (
                  <ListItem
                    key={a.id}
                    aside={
                      canManage ? (
                        <ActionButton
                          action={removePrincipalAction.bind(null, id, "agent", a.id)}
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove ${a.name} from ${group.name}`}
                        >
                          Remove
                        </ActionButton>
                      ) : null
                    }
                  >
                    <Link href={`/app/agents/${a.id}`} className="block text-sm font-medium">
                      {a.name}
                    </Link>
                    <span className="block text-xs text-muted">
                      Agent{a.status === "disabled" ? ", disabled" : ""}
                    </span>
                  </ListItem>
                ))}
              </List>
            )}
            {canManage ? (
              <InlineSelectForm
                action={addPrincipalAction.bind(null, id)}
                name="principal"
                label="Add a person or agent"
                submitLabel="Add"
                options={principalOptions}
                emptyText="Every person and agent is already in this group."
              />
            ) : null}
          </Section>

          <Section
            id="libraries"
            title={`Libraries (${libraries.length})`}
            description="Everyone in the group can search these."
          >
            {libraries.length === 0 ? (
              <p className="text-sm text-muted">No libraries yet.</p>
            ) : (
              <List>
                {libraries.map((l) => (
                  <ListItem
                    key={l.id}
                    aside={
                      <>
                        <LibraryStatus status={l.status} activeRun={null} lastError={null} />
                        {canManage ? (
                          <ActionButton
                            action={revokeAction.bind(null, id, l.id)}
                            variant="ghost"
                            size="sm"
                            aria-label={`Remove ${l.name} from ${group.name}`}
                            confirm={{
                              title: `Stop ${group.name} reading ${l.name}?`,
                              description:
                                "Its people and agents lose access at once, unless another group gives it to them.",
                              confirmLabel: "Remove access",
                            }}
                          >
                            Remove
                          </ActionButton>
                        ) : null}
                      </>
                    }
                  >
                    <Link href={`/app/libraries/${l.id}`} className="text-sm font-medium">
                      {l.name}
                    </Link>
                  </ListItem>
                ))}
              </List>
            )}
            {canManage ? (
              <InlineSelectForm
                action={grantAction.bind(null, id)}
                name="libraryId"
                label="Give access to a library"
                submitLabel="Give access"
                options={libraryOptions}
                emptyText={
                  allLibraries.length === 0 ? (
                    <>
                      No libraries yet. <Link href="/app/libraries/new">Add one</Link>.
                    </>
                  ) : (
                    "It can read every library."
                  )
                }
              />
            ) : null}
          </Section>
        </div>

        {canManage ? (
          <>
            {!isEveryone ? (
              <Section id="rename" title="Settings">
                <div className="max-w-form">
                  <InlineTextForm
                    action={renameGroupAction.bind(null, id)}
                    name="name"
                    label="Name"
                    defaultValue={group.name}
                    submitLabel="Rename"
                    maxLength={60}
                  />
                </div>
              </Section>
            ) : null}
            <Section
              id="delete"
              title="Delete group"
              description="Its people and agents lose the access it gave them. The people, agents and libraries stay."
              className="border-t border-rule pt-10"
            >
              {isEveryone ? (
                <Notice title="New members are added to Everyone only while it exists." />
              ) : null}
              <ActionButton
                action={deleteGroupAction.bind(null, id)}
                variant="danger"
                confirm={{
                  title: `Delete ${group.name}?`,
                  description: `${people.length} people and ${agents.length} agents lose access to ${libraries.length} libraries through this group.`,
                  confirmLabel: "Delete group",
                }}
              >
                Delete group
              </ActionButton>
            </Section>
          </>
        ) : (
          <p className="text-sm text-muted">
            Only owners and admins can change groups. <Badge variant="muted">Read only</Badge>
          </p>
        )}
      </div>
    </>
  );
}
