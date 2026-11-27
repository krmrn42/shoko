/**
 * Dashboard navigation (issue #61): three areas. The menu holds what a person works with,
 * Settings is one area reached from the bottom of the sidebar with its own sub-navigation,
 * and the old Billing address still lands on Billing.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";
import nextConfig from "../next.config";
import {
  ACCESS_GROUP,
  HELP_HREF,
  LIBRARIES_ITEM,
  SETTINGS_HREF,
  SETTINGS_NAV,
  SETTINGS_ROW_HREF,
  START_ITEM,
  currentSettingsItem,
  currentSidebarItem,
} from "../lib/dashboard/nav";

const APP_DIR = path.join(import.meta.dirname, "../app/(app)/app");

/** Every dashboard page's route, with a sample id for dynamic segments. */
function dashboardRoutes(dir = APP_DIR, route = "/app"): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith("_")) continue;
      const segment = entry.name.startsWith("[") ? "abc123" : entry.name;
      routes.push(...dashboardRoutes(path.join(dir, entry.name), `${route}/${segment}`));
    } else if (entry.name === "page.tsx") {
      routes.push(route);
    }
  }
  return routes.sort();
}

describe("sidebar menu", () => {
  it("holds Libraries and the Access group, and neither Billing nor Settings", () => {
    expect(LIBRARIES_ITEM).toEqual({ href: "/app/libraries", label: "Libraries" });
    expect(ACCESS_GROUP.label).toBe("Access");
    expect(ACCESS_GROUP.items.map((i) => i.label)).toEqual([
      "Connect",
      "Agents",
      "Groups",
      "Members",
    ]);
    const menu = [START_ITEM, LIBRARIES_ITEM, ...ACCESS_GROUP.items];
    expect(menu.map((i) => i.label)).not.toContain("Billing");
    expect(menu.map((i) => i.label)).not.toContain("Settings");
    expect(menu.some((i) => i.href.startsWith(SETTINGS_HREF))).toBe(false);
  });

  it("sends Help to the docs", () => {
    expect(HELP_HREF).toBe("/docs");
  });
});

describe("the marked sidebar item", () => {
  const entries = [START_ITEM, LIBRARIES_ITEM, ...ACCESS_GROUP.items].map((i) => i.href);

  it("finds the dashboard pages", () => {
    const routes = dashboardRoutes();
    expect(routes).toContain("/app");
    expect(routes).toContain("/app/libraries/abc123");
    expect(routes).toContain("/app/settings/billing");
    expect(routes).toContain("/app/settings/account");
    // Billing lives under Settings only; the old address is a redirect, not a page.
    expect(routes).not.toContain("/app/billing");
  });

  it.each(dashboardRoutes())("marks exactly one item on %s", (route) => {
    const current = currentSidebarItem(route);
    expect([...entries, SETTINGS_HREF]).toContain(current);
  });

  it.each([
    ["/app", "/app"],
    ["/app/libraries", "/app/libraries"],
    ["/app/libraries/new/github", "/app/libraries"],
    ["/app/connect", "/app/connect"],
    ["/app/agents/abc123", "/app/agents"],
    ["/app/groups/abc123", "/app/groups"],
    ["/app/members/abc123", "/app/members"],
    ["/app/settings", "/app/settings"],
    ["/app/settings/billing", "/app/settings"],
    ["/app/settings/account", "/app/settings"],
  ])("on %s marks %s", (pathname, href) => {
    expect(currentSidebarItem(pathname)).toBe(href);
  });

  it("matches whole path segments only", () => {
    expect(currentSidebarItem("/app/libraries-archive")).toBeNull();
    expect(currentSidebarItem("/app/settingsx")).toBeNull();
    expect(currentSidebarItem("/docs")).toBeNull();
  });
});

describe("settings sub-navigation", () => {
  it("is Organization, Billing, Account, in that order", () => {
    expect(SETTINGS_NAV).toEqual([
      { href: "/app/settings", label: "Organization" },
      { href: "/app/settings/billing", label: "Billing" },
      { href: "/app/settings/account", label: "Account" },
    ]);
  });

  it.each([
    ["/app/settings", "/app/settings"],
    ["/app/settings/billing", "/app/settings/billing"],
    ["/app/settings/billing/anything", "/app/settings/billing"],
    ["/app/settings/account", "/app/settings/account"],
  ])("on %s marks %s", (pathname, href) => {
    expect(currentSettingsItem(pathname)).toBe(href);
  });

  it("is opened by the sidebar's settings row on Account, where Sign out is", () => {
    expect(SETTINGS_NAV.find((i) => i.href === SETTINGS_ROW_HREF)?.label).toBe("Account");
    expect(currentSidebarItem(SETTINGS_ROW_HREF)).toBe(SETTINGS_HREF);
  });

  it("marks nothing outside Settings", () => {
    expect(currentSettingsItem("/app/libraries")).toBeNull();
    expect(currentSettingsItem("/app/settingsx")).toBeNull();
  });

  it("gives every settings page an entry", () => {
    const pages = dashboardRoutes().filter((r) => r.startsWith(SETTINGS_HREF));
    expect(pages).toEqual(SETTINGS_NAV.map((i) => i.href).sort());
  });
});

describe("the old Billing address", () => {
  /** Where Next sends a request, using its own matcher for the configured rules. */
  async function follow(url: string): Promise<string | null> {
    const { pathname, searchParams } = new URL(url, "http://web.test");
    const query = Object.fromEntries(searchParams);
    for (const rule of await nextConfig.redirects!()) {
      const params = getPathMatch(rule.source, { removeUnnamedParams: true, strict: true })(
        pathname,
      );
      if (!params) continue;
      expect(rule.permanent).toBe(false);
      // As Next's router does: the request's query is carried into the destination.
      const { parsedDestination } = prepareDestination({
        appendParamsToQuery: false,
        destination: rule.destination,
        params,
        query,
      });
      const search = new URLSearchParams(
        parsedDestination.query as Record<string, string>,
      ).toString();
      return `${parsedDestination.pathname}${search ? `?${search}` : ""}`;
    }
    return null;
  }

  it.each([
    ["/app/billing", "/app/settings/billing"],
    ["/app/billing?checkout=cancelled", "/app/settings/billing?checkout=cancelled"],
    [
      "/app/billing?checkout=success&session_id=cs_test_a1B2",
      "/app/settings/billing?checkout=success&session_id=cs_test_a1B2",
    ],
    ["/app/billing/invoices/2026", "/app/settings/billing/invoices/2026"],
  ])("sends %s to %s", async (from, to) => {
    expect(await follow(from)).toBe(to);
  });

  it.each([
    "/app/billingx",
    "/app/settings/billing",
    "/app/settings/billing?checkout=cancelled",
    "/app/settings",
    "/app",
    "/docs/billing",
  ])("leaves %s alone", async (url) => {
    expect(await follow(url)).toBeNull();
  });

  it("lands on a dashboard page", async () => {
    expect(dashboardRoutes()).toContain(await follow("/app/billing"));
  });
});
