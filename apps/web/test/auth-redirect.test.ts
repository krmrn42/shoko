// @vitest-environment jsdom
/**
 * `followAuthRedirect` (issue #494): the one place that sends the browser where an auth
 * answer says to go. It goes exactly when Better Auth's own client plugin would have gone,
 * and once.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { followAuthRedirect } from "../lib/auth-redirect";

/** The test DOM's console, as vitest's jsdom environment exposes it (jsdom ships no types). */
interface PageConsole {
  on(event: "jsdomError", listener: (error: Error) => void): void;
  off(event: "jsdomError", listener: (error: Error) => void): void;
}
let navigations: number;
const pageConsole = (globalThis as unknown as { jsdom: { virtualConsole: PageConsole } }).jsdom
  .virtualConsole;
const onPageError = (error: Error) => {
  if (error.message.startsWith("Not implemented: navigation")) navigations++;
};

beforeEach(() => {
  navigations = 0;
  pageConsole.on("jsdomError", onPageError);
});

afterEach(() => {
  pageConsole.off("jsdomError", onPageError);
  window.history.replaceState(null, "", "/");
});

describe("followAuthRedirect", () => {
  it.each([
    ["a loopback callback with a code", "http://127.0.0.1:8765/callback?code=c&state=s"],
    ["a vendor's https callback", "https://claude.ai/api/mcp/auth_callback?error=access_denied"],
    ["an application's own scheme", "cursor://anysphere.cursor-mcp/oauth/callback?code=c"],
    ["this site's consent page", "/consent?client_id=x&sig=y"],
  ])("goes to %s, once", (_, url) => {
    expect(followAuthRedirect({ redirect: true, url })).toBe(true);
    expect(navigations).toBe(1);
  });

  it("goes to another fragment of this page too", () => {
    expect(followAuthRedirect({ redirect: true, url: "#on-the-way" })).toBe(true);
    expect(window.location.hash).toBe("#on-the-way");
  });

  it.each([
    ["says not to go", { redirect: false, url: "/app" }],
    ["does not say to go", { url: "/app" }],
    ["says so in another way than true", { redirect: "true", url: "/app" }],
    ["has no address", { redirect: true }],
    ["has an empty address", { redirect: true, url: "" }],
    ["has an address that is not text", { redirect: true, url: { href: "/app" } }],
    ["has a javascript: address", { redirect: true, url: "javascript:alert(1)" }],
    ["has a data: address", { redirect: true, url: "data:text/html,<p>x</p>" }],
    ["has a vbscript: address", { redirect: true, url: "vbscript:msgbox(1)" }],
    ["is nothing", null],
    ["is not an object", "https://example.test"],
  ])("stays when the answer %s", (_, answer) => {
    expect(followAuthRedirect(answer)).toBe(false);
    expect(navigations).toBe(0);
    expect(window.location.pathname).toBe("/");
  });
});
