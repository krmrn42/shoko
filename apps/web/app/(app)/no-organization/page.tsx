import { redirect } from "next/navigation";
import { AuthFrame, List, ListItem, ToastProvider } from "@shoko/ui";
import { getDb } from "@shoko/db";
import { requireSession } from "@/lib/auth";
import { listMyOrganizations } from "@/lib/dashboard/organization";
import { ActionButton } from "../app/_components/action";
import { InlineTextForm, TypedConfirmForm } from "../app/_components/forms";
import {
  chooseOrgAction,
  createFirstOrgAction,
  deleteAccountWithoutOrganizationAction,
} from "./actions";

export const metadata = { title: "Choose an organization" };

export default async function NoOrganizationPage() {
  const session = await requireSession("/app");
  const orgs = await listMyOrganizations(getDb(), session.user.id);
  const active = session.session.activeOrganizationId;
  if (active && orgs.some((o) => o.id === active)) redirect("/app");

  return (
    <ToastProvider>
      <AuthFrame title={orgs.length > 0 ? "Choose an organization" : "Create an organization"}>
        <p className="text-sm text-muted">
          {orgs.length > 0
            ? "You are no longer in the organization you were using."
            : "You are not in any organization. Create one, or ask someone to invite you."}
        </p>
        {orgs.length > 0 ? (
          <List>
            {orgs.map((o) => (
              <ListItem
                key={o.id}
                aside={
                  <ActionButton action={chooseOrgAction.bind(null, o.id)} size="sm">
                    Open
                  </ActionButton>
                }
              >
                <span className="text-sm font-medium">{o.name}</span>
              </ListItem>
            ))}
          </List>
        ) : null}
        <InlineTextForm
          action={createFirstOrgAction}
          name="name"
          label="New organization"
          submitLabel="Create"
          maxLength={60}
          primary={orgs.length === 0}
        />
        {orgs.length === 0 ? (
          <section className="space-y-3 border-t border-line pt-6" aria-labelledby="delete-account">
            <h2 id="delete-account" className="text-sm font-semibold">
              Delete your account
            </h2>
            <p className="text-sm text-muted">
              Signs you out everywhere and disconnects every AI client you allowed. This cannot be
              undone.
            </p>
            <TypedConfirmForm
              action={deleteAccountWithoutOrganizationAction}
              expected={session.user.email}
              submitLabel="Delete account"
            />
          </section>
        ) : null}
      </AuthFrame>
    </ToastProvider>
  );
}
