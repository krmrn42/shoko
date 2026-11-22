"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavItem } from "@shoko/ui";

/** Dashboard sections. The dashboard agent (phase 3c) fills each page. */
export const NAV = [
  { href: "/app/libraries", label: "Libraries" },
  { href: "/app/connect", label: "Connect" },
  { href: "/app/members", label: "Members" },
  { href: "/app/groups", label: "Groups" },
  { href: "/app/agents", label: "Agents" },
  { href: "/app/billing", label: "Billing" },
  { href: "/app/settings", label: "Settings" },
] as const;

export function SidebarNav() {
  const pathname = usePathname();
  return NAV.map((item) => (
    <NavItem key={item.href} href={item.href} as={Link} active={pathname.startsWith(item.href)}>
      {item.label}
    </NavItem>
  ));
}
