import Link from "next/link";
import { Badge, EmptyState, PageHeader, Section, TBody, THead, Table, Td, Th, Tr } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listAgents } from "@/lib/dashboard/agents";
import { EVERYONE, listGroups } from "@/lib/dashboard/groups";
import { requireMember } from "@/lib/dashboard/roles";
import { formatRelative } from "@/lib/format";
import { createAgentAction } from "./actions";
import { CreateAgentForm } from "./agent-forms";

export const metadata = { title: "Agents" };

export default async function AgentsPage() {
  const ctx = await getDashboardContext("/app/agents");
  const me = await requireMember(ctx);
  const [agents, groups] = await Promise.all([listAgents(ctx), listGroups(ctx)]);
  const canManage = me.can("agent.manage");

  return (
    <>
      <PageHeader
        title="Agents"
        description="An agent is a name for software that runs without a person: CI jobs, bots, servers. It reads the libraries its groups can read, using an API key."
      />
      <div className="space-y-12">
        {agents.length === 0 ? (
          <EmptyState
            title="No agents"
            description="People connect their own AI client from Connect. Create an agent only for software that runs on its own."
          />
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Name</Th>
                <Th>Status</Th>
                <Th className="text-right">Keys</Th>
                <Th className="hidden sm:table-cell">Last used</Th>
              </Tr>
            </THead>
            <TBody>
              {agents.map((a) => (
                <Tr key={a.id}>
                  <Td>
                    <Link href={`/app/agents/${a.id}`} className="font-medium">
                      {a.name}
                    </Link>
                    {a.description ? (
                      <span className="block text-xs text-muted">{a.description}</span>
                    ) : null}
                  </Td>
                  <Td>
                    {a.status === "active" ? (
                      <Badge>Active</Badge>
                    ) : (
                      <Badge variant="muted">Disabled</Badge>
                    )}
                  </Td>
                  <Td className="text-right tabular-nums">{a.activeKeys}</Td>
                  <Td className="hidden whitespace-nowrap sm:table-cell">
                    {formatRelative(a.lastUsedAt)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}

        {canManage ? (
          <Section id="new-agent" title="New agent">
            <CreateAgentForm
              action={createAgentAction}
              groups={groups
                .filter((g) => g.name !== EVERYONE)
                .map((g) => ({ id: g.id, name: g.name }))}
            />
          </Section>
        ) : (
          <p className="text-sm text-muted">Only owners and admins can create agents.</p>
        )}
      </div>
    </>
  );
}
