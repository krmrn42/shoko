/**
 * Issue #459: the subprocessors page said billing was not active and no data went to Stripe,
 * after live billing went on (2026-11-23). The page and every other content page must not
 * say so, and the Stripe row must name what Upgrade, Checkout and the usage report send:
 * `startCheckout` (lib/dashboard/billing.ts), `createBillingGateway` and `stripeMeterSink`
 * (packages/billing/src/stripe.ts).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const contentDir = path.resolve(import.meta.dirname, "..", "content");
const subprocessors = path.join(contentDir, "pages", "subprocessors.md");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** Ways a page could claim that billing is off or that Stripe receives nothing. */
const BILLING_INACTIVE = [
  /not yet active/i,
  /no data (?:is |will be )?(?:sent|goes|reaches|is shared)[^.|]*stripe/i,
  /billing is (?:not|in)active/i,
  /billing (?:is not|isn't) (?:yet )?(?:on|live|enabled)/i,
];

/** The Data cell of the table row whose first cell is `name`. */
function dataCell(markdown: string, name: string): string {
  const row = markdown
    .split("\n")
    .map((line) => line.split("|").map((cell) => cell.trim()))
    .find((cells) => cells[1] === name);
  if (!row) throw new Error(`no row for ${name}`);
  return row[3]!;
}

describe("subprocessors page, Stripe row (#459)", () => {
  const page = readFileSync(subprocessors, "utf8");
  const stripe = dataCell(page, "Stripe");

  it("does not say billing is inactive or that no data is sent to Stripe", () => {
    expect(page).not.toMatch(/no data is sent to Stripe/i);
    expect(page).not.toMatch(/not yet active/i);
  });

  it("names what Upgrade sends: the organization's name and id and the upgrader's email", () => {
    expect(stripe).toMatch(/organization's name and id/i);
    expect(stripe).toMatch(/email address of the person who upgrades/i);
  });

  it("names the payment and billing details entered on Stripe's page", () => {
    expect(stripe).toMatch(/payment and billing details/i);
    expect(stripe).toMatch(/Stripe's (?:checkout )?page/i);
  });

  it("names the subscription and the usage totals", () => {
    expect(stripe).toMatch(/subscription/i);
    expect(stripe).toMatch(/usage totals/i);
  });
});

describe("content pages and help articles (#459)", () => {
  const files = walk(contentDir).filter((f) => f.endsWith(".md"));

  it("finds the pages to check", () => {
    expect(files).toContain(subprocessors);
    expect(files.length).toBeGreaterThan(10);
  });

  it("none says billing is inactive or that no data reaches Stripe", () => {
    const claims = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return BILLING_INACTIVE.filter((p) => p.test(text)).map(
        (p) => `${path.relative(contentDir, file)}: ${p}`,
      );
    });
    expect(claims).toEqual([]);
  });
});
