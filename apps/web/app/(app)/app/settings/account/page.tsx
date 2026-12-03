import { Notice, Section } from "@shoko/ui";
import { signInMethods } from "@/lib/dashboard/account";
import { getDashboardContext } from "@/lib/dashboard/server";
import { googleMovedRecently } from "@shoko/auth/google";
import { GOOGLE_MOVED_NOTICE } from "@/lib/google-sign-in";
import { accountDeletionPlan } from "@/lib/dashboard/organization";
import { SignOutButton } from "../../../../(auth)/sign-out/sign-out-button";
import { InlineTextForm, TypedConfirmForm } from "../../_components/forms";
import {
  changePasswordAction,
  deleteAccountAction,
  sendSetPasswordLinkAction,
  updateProfileAction,
} from "../actions";
import { PasswordForm, SetPasswordForm } from "../settings-forms";
import { SignInMethods } from "../sign-in-methods";

export const metadata = { title: "Account" };

export default async function AccountSettingsPage() {
  const ctx = await getDashboardContext("/app/settings/account");
  const [deletion, methods, googleMoved, [user]] = await Promise.all([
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

  return (
    <div className="space-y-12">
      <Section
        id="profile"
        title="Profile"
        actions={<SignOutButton variant="secondary" size="sm" />}
      >
        <div className="max-w-form space-y-8">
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

      <Section
        id="delete-account"
        title="Delete your account"
        description="Signs you out everywhere and disconnects every AI client you allowed. This cannot be undone."
        className="border-t border-rule pt-10"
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
                  {o.name} is deleted, with its libraries and their search indexes (within minutes),
                  because you are its only member.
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
  );
}
