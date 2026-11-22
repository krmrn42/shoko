import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell, Sidebar, ToastProvider, Wordmark } from "@shoko/ui";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listMyOrganizations } from "@/lib/dashboard/organization";
import { onboardingState } from "@/lib/dashboard/overview";
import { SignOutButton } from "../../(auth)/sign-out/sign-out-button";
import { SidebarNav } from "./sidebar-nav";
import { VerifyEmailBanner } from "./_components/verify-email";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const ctx = await getDashboardContext("/app");
  const orgs = await listMyOrganizations(ctx.db, ctx.actor.userId);
  const org = orgs.find((o) => o.id === ctx.actor.organizationId);
  // The session can point at an organization the person was removed from.
  if (!org) redirect("/no-organization");
  const [user] = await ctx.db.query.users.findMany({
    where: (u, { eq }) => eq(u.id, ctx.actor.userId),
    columns: { name: true, email: true, emailVerified: true },
    limit: 1,
  });
  const onboarding = await onboardingState(ctx);

  return (
    <ToastProvider>
      <AppShell
        sidebar={
          <Sidebar
            header={
              <div className="space-y-1">
                <Link href="/app" className="no-underline">
                  <Wordmark />
                </Link>
                <p className="truncate text-sm text-muted">
                  <Link
                    href="/app/settings"
                    className="text-muted no-underline hover:underline"
                    title={org.name}
                  >
                    {org.name}
                  </Link>
                </p>
              </div>
            }
            footer={
              <div className="space-y-2">
                <p className="truncate text-sm font-medium" title={user?.email}>
                  {user?.name}
                </p>
                <p className="truncate text-xs text-muted">{user?.email}</p>
                <SignOutButton variant="ghost" size="sm" className="px-0!" />
              </div>
            }
          >
            <SidebarNav showStart={!onboarding.done} />
          </Sidebar>
        }
      >
        {user && !user.emailVerified ? <VerifyEmailBanner email={user.email} /> : null}
        {children}
      </AppShell>
    </ToastProvider>
  );
}
