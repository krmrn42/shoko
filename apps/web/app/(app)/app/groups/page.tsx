import Link from "next/link";
import { EmptyState, PageHeader, Section, TBody, THead, Table, Td, Th, Tr } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { EVERYONE, listGroups } from "@/lib/dashboard/groups";
import { requireMember } from "@/lib/dashboard/roles";
import { InlineTextForm } from "../_components/forms";
import { createGroupAction } from "./actions";

export const metadata = { title: "Groups" };

export default async function GroupsPage() {
  const ctx = await getDashboardContext("/app/groups");
  const me = await requireMember(ctx);
  const groups = await listGroups(ctx);
  const canManage = me.can("group.manage");

  return (
    <>
      <PageHeader
        title="Groups"
        description="A group holds people and agents. Give a group a library and everyone in it can read that library."
      />
      <div className="space-y-12">
        {groups.length === 0 ? (
          <EmptyState
            title="No groups yet"
            description="Put people and agents in a group, then give the group read access to a library."
          />
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Name</Th>
                <Th className="text-right">People</Th>
                <Th className="text-right">Agents</Th>
                <Th className="text-right">Libraries</Th>
              </Tr>
            </THead>
            <TBody>
              {groups.map((g) => (
                <Tr key={g.id}>
                  <Td>
                    <Link href={`/app/groups/${g.id}`} className="font-medium">
                      {g.name}
                    </Link>
                    {g.name === EVERYONE ? (
                      <span className="block text-xs text-muted">New members join it</span>
                    ) : g.description ? (
                      <span className="block text-xs text-muted">{g.description}</span>
                    ) : null}
                  </Td>
                  <Td className="text-right tabular-nums">{g.people}</Td>
                  <Td className="text-right tabular-nums">{g.agents}</Td>
                  <Td className="text-right tabular-nums">{g.libraries}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}

        {canManage ? (
          <Section id="new-group" title="New group">
            <div className="max-w-form">
              <InlineTextForm
                action={createGroupAction}
                name="name"
                label="Name"
                placeholder="Support, Engineering, CI agents"
                submitLabel="Create group"
                maxLength={60}
                primary
              />
            </div>
          </Section>
        ) : (
          <p className="text-sm text-muted">Only owners and admins can change groups.</p>
        )}
      </div>
    </>
  );
}
