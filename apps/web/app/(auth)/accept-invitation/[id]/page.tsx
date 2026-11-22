import Link from "next/link";
import { headers } from "next/headers";
import { getAuth } from "@shoko/auth";
import { AuthFrame, Notice } from "@shoko/ui";
import { getSession } from "@/lib/auth";
import { InvitationActions } from "./invitation-actions";

export const metadata = { title: "Invitation" };

export default async function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const here = `/accept-invitation/${id}`;
  const session = await getSession();

  if (!session) {
    return (
      <AuthFrame title="You have been invited">
        <p className="text-sm text-muted">
          Sign in or create an account with the invited email address to continue.
        </p>
        <div className="flex gap-4 text-sm">
          <Link href={`/sign-in?next=${encodeURIComponent(here)}`}>Sign in</Link>
          <Link href={`/sign-up?next=${encodeURIComponent(here)}`}>Create account</Link>
        </div>
      </AuthFrame>
    );
  }

  // Security review H2: only a verified address that matches the invitation can accept it.
  if (!session.user.emailVerified) {
    return (
      <AuthFrame title="Verify your email first">
        <p className="text-sm">
          Open the link we sent to {session.user.email} to verify it, then open this invitation
          again. You can send the link again from the dashboard.
        </p>
        <Link href="/app" className="text-sm">
          Go to the dashboard
        </Link>
      </AuthFrame>
    );
  }

  const invitation = await getAuth()
    .api.getInvitation({ query: { id }, headers: await headers() })
    .catch(() => null);

  if (!invitation || invitation.status !== "pending") {
    return (
      <AuthFrame title="Invitation">
        <Notice tone="error" title="This invitation is not valid.">
          It may have expired, been used, or been sent to a different email address than{" "}
          {session.user.email}.
        </Notice>
        <Link href="/app" className="text-sm">
          Go to the dashboard
        </Link>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title={`Join ${invitation.organizationName}`}>
      <p className="text-sm">
        {invitation.inviterEmail} invited you as <strong>{invitation.role}</strong>.
      </p>
      <InvitationActions invitationId={invitation.id} organizationId={invitation.organizationId} />
    </AuthFrame>
  );
}
