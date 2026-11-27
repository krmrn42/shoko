/**
 * Dashboard navigation, in three areas: Libraries (what I have), Access (how it gets used)
 * and Settings (one area reached from the bottom of the sidebar, with its own sub-navigation).
 */

export interface NavEntry {
  href: string;
  label: string;
}

/** Shown only while onboarding is not done. */
export const START_ITEM: NavEntry = { href: "/app", label: "Get started" };

export const LIBRARIES_ITEM: NavEntry = { href: "/app/libraries", label: "Libraries" };

export const ACCESS_GROUP: { label: string; items: readonly NavEntry[] } = {
  label: "Access",
  items: [
    { href: "/app/connect", label: "Connect" },
    { href: "/app/agents", label: "Agents" },
    { href: "/app/groups", label: "Groups" },
    { href: "/app/members", label: "Members" },
  ],
};

export const HELP_HREF = "/docs";

export const SETTINGS_HREF = "/app/settings";

export const SETTINGS_NAV: readonly NavEntry[] = [
  { href: SETTINGS_HREF, label: "Organization" },
  { href: "/app/settings/billing", label: "Billing" },
  { href: "/app/settings/account", label: "Account" },
];

/**
 * Where the sidebar's settings row goes. The row carries the person's name, so it opens
 * their Account page; Sign out is there, two clicks from any page.
 */
export const SETTINGS_ROW_HREF = "/app/settings/account";

/** True on the page itself and on pages under it, by whole path segments. */
function within(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The sidebar entry to mark on a page: a menu item, or the settings row. */
export function currentSidebarItem(pathname: string): string | null {
  if (pathname === START_ITEM.href) return START_ITEM.href;
  const entries = [LIBRARIES_ITEM.href, ...ACCESS_GROUP.items.map((i) => i.href), SETTINGS_HREF];
  return entries.find((href) => within(pathname, href)) ?? null;
}

/** The settings sub-navigation entry to mark. Organization is the Settings page itself. */
export function currentSettingsItem(pathname: string): string | null {
  if (!within(pathname, SETTINGS_HREF)) return null;
  const deeper = SETTINGS_NAV.find((i) => i.href !== SETTINGS_HREF && within(pathname, i.href));
  return (deeper ?? SETTINGS_NAV[0]!).href;
}
