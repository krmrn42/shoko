/**
 * `sitePath`: the one check for a caller-supplied redirect target. Self-contained (this file
 * and `src/site-path.ts` need nothing else of the package). The hostile table is every form
 * that has got past an earlier check here or is known to get past such checks elsewhere.
 */
import { describe, expect, it } from "vitest";
import { MAX_SITE_PATH_LENGTH, sitePath } from "../src/site-path";
import { HOSTILE, ORIGIN, browserDestination } from "./hostile-redirects";

describe("sitePath", () => {
  it.each(HOSTILE)("refuses %s", (_what, value) => {
    expect(sitePath(value, ORIGIN)).toBeNull();
  });

  it.each([
    ["a path that only looks odd: an at sign", "/@evil.example"],
    ["a path that only looks odd: a host name", "/evil.example"],
    ["a path that only looks odd: a colon", "/https:evil.example"],
    ["an encoded full-width solidus (a path character)", "/%EF%BC%8Fevil.example"],
    ["a target in the query", "/sign-in?next=%2F%2Fevil.example"],
  ])("%s stays on this site wherever a browser takes it", (_what, value) => {
    const path = sitePath(value, ORIGIN);
    expect(path).not.toBeNull();
    expect(path!.startsWith("/") && !path!.startsWith("//")).toBe(true);
    expect(browserDestination(path!).origin).toBe(ORIGIN);
    expect(browserDestination(value).origin).toBe(ORIGIN);
  });

  it.each([null, undefined, 7, {}, [], true, ["/app"]])("refuses a non-string: %j", (value) => {
    expect(sitePath(value, ORIGIN)).toBeNull();
  });

  it.each([
    ["/app", "/app"],
    ["/", "/"],
    ["/app/libraries?tab=1#x", "/app/libraries?tab=1#x"],
    ["/accept-invitation/abc_DEF-123", "/accept-invitation/abc_DEF-123"],
    ["/app/../app/settings", "/app/settings"],
    ["/app/./settings", "/app/settings"],
    ["/consent?client_id=a%2Fb&sig=x%3D", "/consent?client_id=a%2Fb&sig=x%3D"],
    ["/app?q=100%25", "/app?q=100%25"],
    ["/app?q=caf%C3%A9", "/app?q=caf%C3%A9"],
    ["/".padEnd(MAX_SITE_PATH_LENGTH, "a"), "/".padEnd(MAX_SITE_PATH_LENGTH, "a")],
  ])("accepts %j and returns the normalised path", (value, expected) => {
    expect(sitePath(value, ORIGIN)).toBe(expected);
  });

  it("whatever it returns, for any input, a browser resolves to this origin", () => {
    const inputs = [
      ...HOSTILE.map(([, value]) => value),
      "/app",
      "/a//b",
      "/a/%2e%2e/%2e%2e//evil.example",
      "/..//evil.example",
      "/%2e%2e//evil.example",
      "/;/evil.example",
      "/?//evil.example",
    ];
    for (const origin of [ORIGIN, "http://localhost:3000", "http://web.test"]) {
      for (const input of inputs) {
        const path = sitePath(input, origin);
        if (path === null) continue;
        expect(path.startsWith("/") && !path.startsWith("//"), input).toBe(true);
        expect(browserDestination(path, origin).origin, input).toBe(new URL(origin).origin);
      }
    }
  });

  it("refuses everything when the site's own origin is not a URL", () => {
    expect(sitePath("/app", "not a url")).toBeNull();
    expect(sitePath("/app", "")).toBeNull();
  });
});
