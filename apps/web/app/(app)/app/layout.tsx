import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell, Notice, Sidebar, ToastProvider, Wordmark } from "@shoko/ui";
import { billingSummary } from "@/lib/dashboard/billing";
import { getDashboardContext } from "@/lib/dashboard/server";
import { listMyOrganizations } from "@/lib/dashboard/organization";
import { onboardingState } from "@/lib/dashboard/overview";
import { SidebarFooter, SidebarMenu } from "./sidebar-nav";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const ctx = await getDashboardContext("/app");
  const orgs = await listMyOrganizations(ctx.db, ctx.actor.userId);
  const org = orgs.find((o) => o.id === ctx.actor.organizationId);
  // The session can point at an organization the person was removed from.
  if (!org) redirect("/no-organization");
  const [user] = await ctx.db.query.users.findMany({
    where: (u, { eq }) => eq(u.id, ctx.actor.userId),
    columns: { name: true, email: true },
    limit: 1,
  });
  const onboarding = await onboardingState(ctx);
  // D18, D33: payment failed, a plan ended, Team's limits reached, over the free limits.
  // Everyone sees it.
  const urgent = (await billingSummary(ctx)).notices.filter((n) => n.tone === "error");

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
                {/* Named after the person by default, so shown only when there is a choice. */}
                {orgs.length > 1 ? (
                  <p className="truncate text-sm text-muted">
                    <Link
                      href="/app/settings#organizations"
                      className="text-muted no-underline hover:underline"
                      title={`${org.name}: switch organization`}
                    >
                      {org.name}
                    </Link>
                  </p>
                ) : null}
              </div>
            }
            footer={<SidebarFooter name={user?.name || user?.email || "Account"} />}
          >
            <SidebarMenu showStart={!onboarding.done} />
          </Sidebar>
        }
      >
        {urgent.length ? (
          <div className="mb-8 space-y-2">
            {urgent.map((n) => (
              <Notice key={n.title} tone="error" title={n.title}>
                <Link href="/app/settings/billing">Billing</Link>
              </Notice>
            ))}
          </div>
        ) : null}
        {children}
      </AppShell>
    </ToastProvider>
  );
}
