import Link from "next/link";
import { memberLimitMessage } from "@shoko/auth";
import {
  Badge,
  CopyButton,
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
import { listMembers } from "@/lib/dashboard/members";
import { formatDate, roleLabel } from "@/lib/format";
import { ActionButton } from "../_components/action";
import { cancelInviteAction, inviteAction, leaveAction } from "./actions";
import { InviteForm } from "./member-forms";

export const metadata = { title: "Members" };

export default async function MembersPage() {
  const ctx = await getDashboardContext("/app/members");
  const { members, invitations, me, owners, memberLimit } = await listMembers(ctx);
  const canManage = me.can("member.manage");
  const soleOwner = me.isOwner && owners <= 1;

  return (
    <>
      <PageHeader
        title="Members"
        description="People in this organization. Each connects their own AI client and reads what their role and groups allow."
      />
      <div className="space-y-12">
        <Table>
          <THead>
            <Tr>
              <Th>Name</Th>
              <Th>Role</Th>
              <Th className="hidden sm:table-cell">Joined</Th>
            </Tr>
          </THead>
          <TBody>
            {members.map((m) => (
              <Tr key={m.id}>
                <Td>
                  <Link href={`/app/members/${m.id}`} className="font-medium">
                    {m.name}
                  </Link>
                  {m.userId === ctx.actor.userId ? (
                    <span className="ml-2 text-xs text-muted">You</span>
                  ) : null}
                  <span className="block text-xs break-all text-muted">{m.email}</span>
                </Td>
                <Td>
                  {m.roles.includes("member") ? (
                    roleLabel(m.roles)
                  ) : (
                    <span className="font-medium">{roleLabel(m.roles)}</span>
                  )}
                </Td>
                <Td className="hidden whitespace-nowrap sm:table-cell">{formatDate(m.joinedAt)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>

        {canManage && memberLimit.reached && memberLimit.limit !== null ? (
          // #375: the server refuses any invitation now; say so instead of offering the form.
          <Section id="invite" title="Invite someone">
            <Notice
              title={memberLimitMessage(
                memberLimit.limit,
                me.can("billing.manage") ? "owner" : "other",
              )}
            >
              {me.can("billing.manage") ? (
                <Link href="/app/settings/billing">Go to Billing</Link>
              ) : null}
            </Notice>
          </Section>
        ) : canManage ? (
          <Section
            id="invite"
            title="Invite someone"
            description="You get a link to send. If email is set up, Shoko sends it too."
          >
            <InviteForm action={inviteAction} canInviteOwner={me.isOwner} />
          </Section>
        ) : null}

        {canManage && invitations.length > 0 ? (
          <Section
            id="pending"
            title={`Pending invitations (${invitations.length})`}
            description={
              memberLimit.reached && memberLimit.limit !== null
                ? `Nobody can accept these while this organization has ${memberLimit.limit} members or more.`
                : undefined
            }
          >
            <Table>
              <THead>
                <Tr>
                  <Th>Email</Th>
                  <Th>Role</Th>
                  <Th className="hidden sm:table-cell">Expires</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </Tr>
              </THead>
              <TBody>
                {invitations.map((i) => (
                  <Tr key={i.id}>
                    <Td className="break-all">{i.email}</Td>
                    <Td>
                      <Badge variant="muted">{roleLabel([i.role ?? "member"])}</Badge>
                    </Td>
                    <Td className="hidden whitespace-nowrap sm:table-cell">
                      {formatDate(i.expiresAt)}
                    </Td>
                    <Td className="text-right">
                      <div className="flex justify-end gap-2">
                        <CopyButton text={i.link} label="Copy link" />
                        <ActionButton
                          action={cancelInviteAction.bind(null, i.id)}
                          variant="ghost"
                          size="sm"
                          aria-label={`Cancel the invitation for ${i.email}`}
                        >
                          Cancel
                        </ActionButton>
                      </div>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </Section>
        ) : null}

        <Section
          id="leave"
          title="Leave this organization"
          description={
            soleOwner
              ? "You are the only owner. Make someone else an owner first, or delete the organization in Settings, Organization."
              : "You lose access to its libraries, and AI clients you connected here stop working."
          }
          className="border-t border-rule pt-10"
        >
          <ActionButton
            action={leaveAction}
            variant="danger"
            disabled={soleOwner}
            confirm={{
              title: "Leave this organization?",
              description:
                "You lose access to its libraries at once. Someone will have to invite you to come back. API keys you created for its agents keep working until an admin revokes them.",
              confirmLabel: "Leave",
            }}
          >
            Leave organization
          </ActionButton>
        </Section>
      </div>
    </>
  );
}
