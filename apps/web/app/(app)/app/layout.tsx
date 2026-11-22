import type { ReactNode } from "react";
import { headers } from "next/headers";
import Link from "next/link";
import { getAuth } from "@shoko/auth";
import { AppShell, Sidebar, ToastProvider, Wordmark } from "@shoko/ui";
import { requireSession } from "@/lib/auth";
import { SignOutButton } from "../../(auth)/sign-out/sign-out-button";
import { SidebarNav } from "./sidebar-nav";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const session = await requireSession("/app");
  const org = session.session.activeOrganizationId
    ? await getAuth()
        .api.getFullOrganization({ headers: await headers() })
        .catch(() => null)
    : null;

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
                <p className="truncate text-sm text-muted" title={org?.name}>
                  {org?.name ?? "No organization"}
                </p>
              </div>
            }
            footer={
              <div className="space-y-2">
                <p className="truncate text-sm font-medium" title={session.user.email}>
                  {session.user.name}
                </p>
                <p className="truncate text-xs text-muted">{session.user.email}</p>
                <SignOutButton variant="ghost" size="sm" className="px-0!" />
              </div>
            }
          >
            <SidebarNav />
          </Sidebar>
        }
      >
        {children}
      </AppShell>
    </ToastProvider>
  );
}
