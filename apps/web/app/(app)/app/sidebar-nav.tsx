"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavItem } from "@shoko/ui";

/** Dashboard sections, in the order a new person needs them. */
export const NAV = [
  { href: "/app/libraries", label: "Libraries" },
  { href: "/app/connect", label: "Connect" },
  { href: "/app/agents", label: "Agents" },
  { href: "/app/groups", label: "Groups" },
  { href: "/app/members", label: "Members" },
  { href: "/app/billing", label: "Billing" },
  { href: "/app/settings", label: "Settings" },
] as const;

export function SidebarNav({ showStart }: { showStart: boolean }) {
  const pathname = usePathname();
  return (
    <>
      {showStart ? (
        <NavItem href="/app" as={Link} active={pathname === "/app"}>
          Get started
        </NavItem>
      ) : null}
      {NAV.map((item) => (
        <NavItem key={item.href} href={item.href} as={Link} active={pathname.startsWith(item.href)}>
          {item.label}
        </NavItem>
      ))}
    </>
  );
}
