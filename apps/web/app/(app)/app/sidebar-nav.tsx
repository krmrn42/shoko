"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavGroup, NavItem, SettingsIcon } from "@shoko/ui";
import {
  ACCESS_GROUP,
  HELP_HREF,
  LIBRARIES_ITEM,
  SETTINGS_HREF,
  SETTINGS_ROW_HREF,
  START_ITEM,
  currentSidebarItem,
} from "@/lib/dashboard/nav";

/** The menu: what a person works with. Settings and billing are not here (see the footer). */
export function SidebarMenu({ showStart }: { showStart: boolean }) {
  const current = currentSidebarItem(usePathname());
  return (
    <>
      {[...(showStart ? [START_ITEM] : []), LIBRARIES_ITEM].map((item) => (
        <NavItem key={item.href} href={item.href} as={Link} active={current === item.href}>
          {item.label}
        </NavItem>
      ))}
      <NavGroup label={ACCESS_GROUP.label}>
        {ACCESS_GROUP.items.map((item) => (
          <NavItem key={item.href} href={item.href} as={Link} active={current === item.href}>
            {item.label}
          </NavItem>
        ))}
      </NavGroup>
    </>
  );
}

/** Pinned to the bottom: Help, then the person's own row, which opens Settings. */
export function SidebarFooter({ name }: { name: string }) {
  const current = currentSidebarItem(usePathname());
  return (
    <>
      <NavItem href={HELP_HREF} as={Link}>
        Help
      </NavItem>
      <NavItem
        href={SETTINGS_ROW_HREF}
        as={Link}
        active={current === SETTINGS_HREF}
        title="Settings"
        icon={<SettingsIcon />}
      >
        <span className="sr-only">Settings, </span>
        {name}
      </NavItem>
    </>
  );
}
