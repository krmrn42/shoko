import { Badge, List, ListItem, Notice, PageHeader, Section } from "@shoko/ui";
import { signInMethods } from "@/lib/dashboard/account";
import { getDashboardContext } from "@/lib/dashboard/server";
import { googleMovedRecently } from "@shoko/auth/google";
import { GOOGLE_MOVED_NOTICE } from "@/lib/google-sign-in";
import {
  accountDeletionPlan,
  listMyOrganizations,
  organizationSummary,
} from "@/lib/dashboard/organization";
import { requireMember } from "@/lib/dashboard/roles";
import { roleLabel } from "@/lib/format";
import { ActionButton } from "../_components/action";
import { InlineTextForm, TypedConfirmForm } from "../_components/forms";
import {
  changePasswordAction,
  createOrgAction,
  deleteAccountAction,
  deleteOrgAction,
  renameOrgAction,
  sendSetPasswordLinkAction,
  switchOrgAction,
  updateProfileAction,
} from "./actions";
import { PasswordForm, SetPasswordForm } from "./settings-forms";
import { SignInMethods } from "./sign-in-methods";

export const metadata = { title: "Settings" };

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export default async function SettingsPage() {
  const ctx = await getDashboardContext("/app/settings");
  const me = await requireMember(ctx);
  const [orgs, summary, deletion, methods, googleMoved, [user]] = await Promise.all([
    listMyOrganizations(ctx.db, ctx.actor.userId),
    organizationSummary(ctx),
    accountDeletionPlan(ctx.db, ctx.actor.userId),
    signInMethods(ctx.db, ctx.actor.userId),
    // A fact the sign-in recorded for this account, not a flag in the URL.
    googleMovedRecently(ctx.db, ctx.actor.userId),
    ctx.db.query.users.findMany({
      where: (u, { eq }) => eq(u.id, ctx.actor.userId),
      columns: { name: true, email: true },
      limit: 1,
    }),
  ]);
  const org = orgs.find((o) => o.id === ctx.actor.organizationId)!;

  return (
    <>
      <PageHeader title="Settings" />
      {/* Names here are text people chose (a person, an organization, a Google account):
          one unbroken run of 80 characters must wrap, not widen the page at phone width.
          `overflow-wrap` is inherited, so this covers every section below. */}
      <div className="space-y-14 [overflow-wrap:anywhere]">
        <Section id="organization" title="Organization">
          <div className="max-w-xl">
            {me.can("member.manage") ? (
              <InlineTextForm
                action={renameOrgAction}
                name="name"
                label="Name"
                defaultValue={org.name}
                submitLabel="Save"
                maxLength={60}
              />
            ) : (
              <p className="text-sm">
                {org.name}{" "}
                <span className="text-muted">(only owners and admins can rename it)</span>
              </p>
            )}
          </div>
        </Section>

        <Section
          id="organizations"
          title="Your organizations"
          description="Libraries, people and agents belong to one organization. The dashboard and your new AI connections use the one marked Current."
        >
          <List className="max-w-2xl">
            {orgs.map((o) => (
              <ListItem
                key={o.id}
                aside={
                  o.id === ctx.actor.organizationId ? (
                    <Badge variant="solid">Current</Badge>
                  ) : (
                    <ActionButton action={switchOrgAction.bind(null, o.id)} size="sm">
                      Switch
                    </ActionButton>
                  )
                }
              >
                <span className="block text-sm font-medium">{o.name}</span>
                <span className="block text-xs text-muted">{roleLabel(o.roles)}</span>
              </ListItem>
            ))}
          </List>
          <div className="max-w-xl pt-2">
            <InlineTextForm
              action={createOrgAction}
              name="name"
              label="New organization"
              placeholder="Acme"
              submitLabel="Create"
              maxLength={60}
            />
          </div>
        </Section>

        <Section id="profile" title="Profile">
          <div className="max-w-xl space-y-8">
            {googleMoved && methods.google ? (
              <Notice title={GOOGLE_MOVED_NOTICE.title}>{GOOGLE_MOVED_NOTICE.detail}</Notice>
            ) : null}
            <InlineTextForm
              action={updateProfileAction}
              name="name"
              label="Your name"
              defaultValue={user?.name}
              submitLabel="Save"
            />
            <p className="text-sm">
              <span className="text-muted">Email:</span> {user?.email}
            </p>
            {methods.password ? (
              <PasswordForm action={changePasswordAction} />
            ) : (
              <SetPasswordForm
                action={sendSetPasswordLinkAction}
                email={user?.email ?? ""}
                google={methods.google}
              />
            )}
          </div>
        </Section>

        <SignInMethods ctx={ctx} email={user?.email ?? ""} />

        {me.can("organization.delete") ? (
          <Section
            id="delete-organization"
            title="Delete this organization"
            description={`Deletes ${org.name} and everything in it: ${plural(summary.libraries, "library", "libraries")} with their indexes, ${plural(summary.agents, "agent", "agents")} and their keys, and access for ${plural(summary.members, "person", "people")}. It disappears for everyone at once; its search indexes are deleted within minutes. Your sources are not touched. This cannot be undone.`}
            className="border-t border-line pt-10"
          >
            <TypedConfirmForm
              action={deleteOrgAction}
              expected={org.name}
              submitLabel="Delete organization"
            />
          </Section>
        ) : null}

        <Section
          id="delete-account"
          title="Delete your account"
          description="Signs you out everywhere and disconnects every AI client you allowed. This cannot be undone."
          className="border-t border-line pt-10"
        >
          {deletion.blocks.length > 0 ? (
            <Notice
              tone="error"
              title={`You are the only owner of ${deletion.blocks.map((o) => o.name).join(", ")}.`}
            >
              Make someone else an owner there, or delete it, before deleting your account.
            </Notice>
          ) : (
            <>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {deletion.deletes.map((o) => (
                  <li key={o.id}>
                    {o.name} is deleted, with its libraries and their search indexes (within
                    minutes), because you are its only member.
                  </li>
                ))}
                {deletion.leaves.map((o) => (
                  <li key={o.id}>You leave {o.name}. It keeps its libraries and people.</li>
                ))}
              </ul>
              {user ? (
                <TypedConfirmForm
                  action={deleteAccountAction}
                  expected={user.email}
                  submitLabel="Delete account"
                />
              ) : null}
            </>
          )}
        </Section>
      </div>
    </>
  );
}
