// @vitest-environment jsdom
/**
 * The browser auth client never moves the browser itself (issue #494). Better Auth's clients
 * follow every answer that says `{ redirect: true, url }`; Shoko's forms follow it themselves
 * (`followAuthRedirect` in apps/web), and with both the browser went to an application's
 * address twice. Driven through the real client over a `fetch` that answers as the server
 * does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "@shoko/auth/client";

/** The test DOM's console, as vitest's jsdom environment exposes it (jsdom ships no types). */
interface PageConsole {
  on(event: "jsdomError", listener: (error: Error) => void): void;
  off(event: "jsdomError", listener: (error: Error) => void): void;
}
/** How many times the page left for another document (this DOM reports each, and stays). */
let navigations: number;
let hashChanges: number;
const pageConsole = (globalThis as unknown as { jsdom: { virtualConsole: PageConsole } }).jsdom
  .virtualConsole;
const onPageError = (error: Error) => {
  if (error.message.startsWith("Not implemented: navigation")) navigations++;
};
const onHashChange = () => hashChanges++;

function answerEverythingWith(body: unknown) {
  vi.stubGlobal("fetch", async () => Response.json(body));
}

beforeEach(() => {
  navigations = 0;
  hashChanges = 0;
  pageConsole.on("jsdomError", onPageError);
  window.addEventListener("hashchange", onHashChange);
});

afterEach(() => {
  pageConsole.off("jsdomError", onPageError);
  window.removeEventListener("hashchange", onHashChange);
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("an answer that says where to go", () => {
  it.each([
    ["Allow", () => authClient.oauth2.consent({ accept: true })],
    ["Deny", () => authClient.oauth2.consent({ accept: false })],
    ["a sign-in", () => authClient.signIn.email({ email: "a@example.test", password: "x" })],
    ["Continue with Google", () => authClient.signIn.social({ provider: "google" })],
    ["an organization switch", () => authClient.organization.setActive({ organizationId: "o" })],
  ])("%s: handed to the caller, and the browser stays", async (_, call) => {
    const answer = { redirect: true, url: "http://127.0.0.1:8765/callback?code=c&state=s" };
    answerEverythingWith(answer);
    const { data, error } = await call();
    expect(error).toBeNull();
    expect(data).toEqual(answer);
    expect(navigations).toBe(0);
  });

  it("not even within the page", async () => {
    // A move to another fragment of this page is the one navigation this DOM carries out.
    answerEverythingWith({ redirect: true, url: `${window.location.href}#elsewhere` });
    await authClient.oauth2.consent({ accept: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(window.location.hash).toBe("");
    expect(hashChanges).toBe(0);
  });
});
