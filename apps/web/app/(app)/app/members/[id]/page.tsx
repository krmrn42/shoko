import Link from "next/link";
import { notFound } from "next/navigation";
import { BackLink, Facts, List, ListItem, PageHeader, Section } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { getMember } from "@/lib/dashboard/members";
import { groupsOf, librariesReadableBy } from "@/lib/dashboard/groups";
import { requireMember } from "@/lib/dashboard/roles";
import { formatDate, roleLabel } from "@/lib/format";
import { ActionButton } from "../../_components/action";
import { LibraryStatus } from "../../_components/status";
import { changeRoleAction, removeMemberAction } from "../actions";
import { RoleForm } from "../member-forms";

export const metadata = { title: "Member" };

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getDashboardContext(`/app/members/${id}`);
  const me = await requireMember(ctx);
  const member = await getMember(ctx, id);
  if (!member) notFound();
  const principal = { type: "user" as const, id: member.userId };
  const [memberOf, readable] = await Promise.all([
    groupsOf(ctx, principal),
    librariesReadableBy(ctx, principal),
  ]);
  const isSelf = member.userId === ctx.actor.userId;
  const admin = member.roles.includes("owner") || member.roles.includes("admin");
  const canManage = me.can("member.manage") && (!member.roles.includes("owner") || me.isOwner);
  const current = member.roles.includes("owner")
    ? "owner"
    : member.roles.includes("admin")
      ? "admin"
      : "member";

  return (
    <>
      <BackLink href="/app/members" as={Link}>
        Members
      </BackLink>
      <PageHeader title={member.name} description={member.email} />
      <div className="space-y-12">
        <Facts
          items={[
            { label: "Role", value: roleLabel(member.roles) },
            { label: "Joined", value: formatDate(member.joinedAt) },
            { label: "Libraries they can read", value: readable.length },
          ]}
        />

        <div className="grid gap-12 lg:grid-cols-2">
          <Section
            id="readable"
            title="Libraries they can read"
            description={
              admin
                ? "Owners and admins read every library."
                : "Through the groups listed here. Their AI clients read the same."
            }
          >
            {readable.length === 0 ? (
              <p className="text-sm text-muted">
                None yet. Add them to a group that has a library.
              </p>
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
          <Section id="groups" title="Groups">
            {memberOf.length === 0 ? (
              <p className="text-sm text-muted">In no groups.</p>
            ) : (
              <List>
                {memberOf.map((g) => (
                  <ListItem key={g.id}>
                    <Link href={`/app/groups/${g.id}`} className="text-sm font-medium">
                      {g.name}
                    </Link>
                  </ListItem>
                ))}
              </List>
            )}
            <p className="text-sm text-muted">
              Change group membership from each group&apos;s page.
            </p>
          </Section>
        </div>

        {canManage ? (
          <Section id="role" title="Role">
            <div className="max-w-xl">
              <RoleForm
                action={changeRoleAction.bind(null, id)}
                current={current}
                canSetOwner={me.isOwner}
              />
            </div>
          </Section>
        ) : null}

        {canManage && !isSelf ? (
          <Section
            id="remove"
            title="Remove from organization"
            description="They lose access to every library here at once, and their connected AI clients stop working."
            className="border-t border-line pt-10"
          >
            <ActionButton
              action={removeMemberAction.bind(null, id)}
              variant="danger"
              confirm={{
                title: `Remove ${member.name}?`,
                description: `${member.email} loses access at once. You can invite them again later.`,
                confirmLabel: "Remove",
              }}
            >
              Remove {member.name}
            </ActionButton>
          </Section>
        ) : null}
      </div>
    </>
  );
}
