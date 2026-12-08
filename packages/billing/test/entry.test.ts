/**
 * `@shoko/billing`'s entry never loads the Stripe SDK (index.ts): the MCP service and the
 * worker's sync path import it on every cold start (#379 review). The client is
 * `@shoko/billing/stripe`.
 */
import { expect, it, vi } from "vitest";

it("importing @shoko/billing does not load the Stripe SDK", async () => {
  let loaded = false;
  vi.resetModules();
  vi.doMock("stripe", () => {
    loaded = true;
    return { default: class {} };
  });
  const billing = await import("../src/index");
  expect(billing.isTeamSubscription).toBeTypeOf("function");
  expect(loaded).toBe(false);
  // The check itself sees the SDK when a module does load it.
  await import("../src/stripe");
  expect(loaded).toBe(true);
  vi.doUnmock("stripe");
});
