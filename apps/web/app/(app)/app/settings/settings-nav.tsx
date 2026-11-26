"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SubNav } from "@shoko/ui";
import { SETTINGS_NAV, currentSettingsItem } from "@/lib/dashboard/nav";

export function SettingsNav() {
  const current = currentSettingsItem(usePathname());
  return (
    <SubNav
      label="Settings"
      as={Link}
      items={SETTINGS_NAV.map((item) => ({ ...item, active: item.href === current }))}
    />
  );
}
