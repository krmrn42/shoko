/**
 * Issue #350: while paid plans are not on sale (`PAID_PLANS_ON_SALE`), the pricing page and
 * the help say so and offer no upgrade, also where Stripe is configured; on sale, as merged
 * since the paid plan's updates bound is on, they offer it. The server's refusal and Billing
 * are in billing.test.ts.
 */
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PAID_PLANS_ON_SALE } from "@shoko/config";
import type * as ContentModule from "../app/(marketing)/_lib/content";
import type * as SiteModule from "../app/(marketing)/_lib/site";

let content: typeof ContentModule;
let site: typeof SiteModule;

beforeAll(async () => {
  process.chdir(path.resolve(import.meta.dirname, ".."));
  content = await import("../app/(marketing)/_lib/content");
  site = await import("../app/(marketing)/_lib/site");
});

afterEach(() => vi.unstubAllEnvs());

function stripeConfigured(on: boolean) {
  vi.stubEnv("STRIPE_SECRET_KEY", on ? "sk_test_fixture" : "");
  vi.stubEnv("STRIPE_SK", "");
  vi.stubEnv("STRIPE_PRICE_ID", on ? "price_fixture" : "");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", on ? "whsec_fixture" : "");
}

const NOT_YET = "Paid plans cannot be purchased yet. Everyone is on the free plan for now.";
const START = "Start the paid plan in the dashboard, under Settings, Billing.";

describe("the pricing page", () => {
  it("as merged, offers the paid plan where Stripe is configured", () => {
    expect(PAID_PLANS_ON_SALE).toBe(true);
    stripeConfigured(true);
    expect(site.paidPlansCanBeBought()).toBe(true);
    const pricing = content.getText("pricing")!.markdown;
    expect(pricing).toContain(START);
    expect(pricing).not.toContain(NOT_YET);
  });

  it("not on sale, says paid plans cannot be purchased although Stripe is configured", () => {
    stripeConfigured(true);
    expect(site.paidPlansCanBeBought(false)).toBe(false);
    expect(content.fill("{{billingNote}}", false)).toBe(NOT_YET);
  });

  it("on sale, follows the Stripe configuration", () => {
    stripeConfigured(true);
    expect(site.paidPlansCanBeBought(true)).toBe(true);
    expect(content.fill("{{billingNote}}", true)).toBe(START);
    stripeConfigured(false);
    expect(site.paidPlansCanBeBought(true)).toBe(false);
    expect(content.fill("{{billingNote}}", true)).toBe(NOT_YET);
  });
});

describe("the help", () => {
  it("as merged, has no note on Billing and offers the upgrade where room runs out", () => {
    const billing = content.getDoc("billing")!.markdown;
    expect(billing).not.toContain("cannot be purchased");
    expect(content.getDoc("sync-and-limits")!.markdown).toContain(
      "To make room, delete a library or narrow this one to fewer repositories, projects, spaces or teams, or upgrade. Then press",
    );
    expect(content.getDoc("troubleshooting")!.markdown).toContain(
      "the plan is full. Delete a library, or upgrade. See",
    );
    expect(billing).toContain(
      "- **Upgrade**: the owner presses **Upgrade** in **Settings**, **Billing** and enters a card on Stripe's page.",
    );
  });

  it("not on sale, says so and offers no upgrade", () => {
    expect(content.fill("{{paidPlansNote}}", false)).toBe(
      "**Paid plans cannot be purchased yet.** Everyone is on the free plan for now, and **Settings**, **Billing** has no **Upgrade**. What this page says about the paid plan applies once it can be bought.",
    );
    expect(content.fill("{{upgradeStep}}", false)).toBe(
      "not yet. Paid plans cannot be purchased, so **Settings**, **Billing** has no **Upgrade**.",
    );
  });

  it("on sale, has no note and offers the upgrade", () => {
    expect(content.fill("A.{{paidPlansNote}}", true)).toBe("A.");
    expect(content.fill("Delete a library{{orUpgrade}}.", true)).toBe(
      "Delete a library, or upgrade.",
    );
    expect(content.fill("Delete a library{{orUpgrade}}.", false)).toBe("Delete a library.");
    expect(content.fill("{{upgradeStep}}", true)).toBe(
      "the owner presses **Upgrade** in **Settings**, **Billing** and enters a card on Stripe's page. The plan changes as soon as Stripe confirms.",
    );
  });
});
