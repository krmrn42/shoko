import { Badge, List, ListItem, Section } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listMyOrganizations, organizationSummary } from "@/lib/dashboard/organization";
import { requireMember } from "@/lib/dashboard/roles";
import { roleLabel } from "@/lib/format";
import { ActionButton } from "../_components/action";
import { InlineTextForm, TypedConfirmForm } from "../_components/forms";
import { createOrgAction, deleteOrgAction, renameOrgAction, switchOrgAction } from "./actions";

export const metadata = { title: "Settings" };

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export default async function SettingsPage() {
  const ctx = await getDashboardContext("/app/settings");
  const me = await requireMember(ctx);
  const [orgs, summary] = await Promise.all([
    listMyOrganizations(ctx.db, ctx.actor.userId),
    organizationSummary(ctx),
  ]);
  const org = orgs.find((o) => o.id === ctx.actor.organizationId)!;

  return (
    <div className="space-y-12">
      <Section id="organization" title="Organization">
        <div className="max-w-form">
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
              {org.name} <span className="text-muted">(only owners and admins can rename it)</span>
            </p>
          )}
        </div>
      </Section>

      <Section
        id="organizations"
        title="Your organizations"
        description="Libraries, people and agents belong to one organization. The dashboard and your new AI connections use the one marked Current."
      >
        <List className="max-w-text">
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
        <div className="max-w-form pt-2">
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

      {me.can("organization.delete") ? (
        <Section
          id="delete-organization"
          title="Delete this organization"
          description={`Deletes ${org.name} and everything in it: ${plural(summary.libraries, "library", "libraries")} with their indexes, ${plural(summary.agents, "agent", "agents")} and their keys, and access for ${plural(summary.members, "person", "people")}. It disappears for everyone at once; its search indexes are deleted within minutes. Your sources are not touched. This cannot be undone.`}
          className="border-t border-rule pt-10"
        >
          <TypedConfirmForm
            action={deleteOrgAction}
            expected={org.name}
            submitLabel="Delete organization"
          />
        </Section>
      ) : null}
    </div>
  );
}
