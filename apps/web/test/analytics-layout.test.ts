/**
 * Issue #259: with no PostHog project key, no page carries the analytics component, so no
 * page loads any analytics code (the SDK is a chunk only that component imports) and nothing
 * is sent. That is the behaviour before analytics existed, and it stays the default.
 */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTests } from "@shoko/config";
import { Analytics } from "../app/analytics";
import RootLayout from "../app/layout";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

/** Every element of a rendered tree (no component is called). */
function elements(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const children = (node.props as { children?: ReactNode }).children;
  return [node, ...elements(children)];
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://unused/unused");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-0001");
  vi.stubEnv("WORKER_SHARED_SECRET", "test-worker-secret-0001");
  vi.stubEnv("POSTHOG_PROJECT_KEY", "");
  resetConfigForTests();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetConfigForTests();
});

describe("RootLayout", () => {
  it("renders no analytics without a project key", async () => {
    const tree = await RootLayout({ children: "page" });
    expect(elements(tree).filter((e) => e.type === Analytics)).toEqual([]);
  });

  it("renders the analytics component, with the key, once one is configured", async () => {
    vi.stubEnv("POSTHOG_PROJECT_KEY", "phc_TestProjectKey0123456789");
    resetConfigForTests();
    const found = elements(await RootLayout({ children: "page" })).filter(
      (e) => e.type === Analytics,
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.props).toEqual({ projectKey: "phc_TestProjectKey0123456789" });
  });
});
