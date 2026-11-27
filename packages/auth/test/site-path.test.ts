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

  // Fifth review, N3. A fixed seed, so a failure can be run again.
  it("is idempotent and stays on the site for generated inputs: what it returns, it accepts again unchanged", () => {
    const pieces = [
      "/",
      "/",
      "/",
      "\\",
      "%",
      "%2",
      "%2e",
      "%2E",
      "%2f",
      "%2F",
      "%5c",
      "%5C",
      "%25",
      "%09",
      "%0a",
      "%00",
      "%ff",
      "%c3",
      "%c3%a9",
      ".",
      "..",
      "./",
      "../",
      "//",
      "evil.example",
      "app",
      "a",
      "b",
      "?",
      "#",
      "@",
      ":",
      ";",
      "=",
      "&",
      "x=1",
      "next=",
      "\t",
      "\n",
      " ",
      "~",
      "+",
      "e",
      "f",
      "2",
      "5",
      "c",
    ];
    let seed = 0x5eed1234;
    const next = () => {
      // xorshift32
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 0x100000000;
    };
    const decode = (text: string) =>
      text.replace(/%([0-9A-Fa-f]{2})/g, (_m, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      );
    let accepted = 0;
    for (let i = 0; i < 300_000; i++) {
      const length = 1 + Math.floor(next() * 9);
      // Most start with a slash, as anything that could be accepted must.
      let input = next() < 0.8 ? "/" : "";
      for (let n = 0; n < length; n++) input += pieces[Math.floor(next() * pieces.length)];
      const path = sitePath(input, ORIGIN);
      if (path === null) continue;
      accepted++;
      const context = JSON.stringify({ input, path });
      expect(sitePath(path, ORIGIN), context).toBe(path);
      expect(path.startsWith("/") && !path.startsWith("//"), context).toBe(true);
      expect(browserDestination(path).origin, context).toBe(ORIGIN);
      // Whoever decodes it later, once or more, still holds a path on this site.
      let decoded = path;
      for (let round = 0; round < 3; round++) {
        decoded = decode(decoded);
        // eslint-disable-next-line no-control-regex -- matching control characters is the point
        expect(/^\/(?!\/)/.test(decoded) && !/[\u0000-\u001f\u007f\\]/.test(decoded), context).toBe(
          true,
        );
        expect(browserDestination(decoded).origin, context).toBe(ORIGIN);
        // ...also after that reader's own URL parser has normalised it.
        expect(new URL(decoded, ORIGIN).pathname.startsWith("//"), context).toBe(false);
      }
      expect(/%(?![0-9A-Fa-f]{2})/.test(path), context).toBe(false);
    }
    // The generator does reach accepted paths, in number.
    expect(accepted).toBeGreaterThan(5_000);
  });

  it.each([
    "/%2e/%2fevil.example",
    "/x/../%5Cevil.example",
    "/a/%2e%2e/%09/evil",
    "/./%2f%2fevil",
    "/%5Cevil.example?x=%",
    "/%09/evil.example?%",
  ])("the reviewer's bypass %j is refused", (value) => {
    expect(sitePath(value, ORIGIN)).toBeNull();
  });

  it("what it accepts, it returns in a form it accepts again", () => {
    for (const value of [
      "/app/./settings",
      "/app/../app/settings",
      "/a/%2e/b",
      "/a/b/%2e%2e/c?x=%2e",
    ]) {
      const path = sitePath(value, ORIGIN);
      expect(path, value).not.toBeNull();
      expect(sitePath(path, ORIGIN), value).toBe(path);
    }
    expect(sitePath("/a/%2e/b", ORIGIN)).toBe("/a/b");
  });

  it("refuses everything when the site's own origin is not a URL", () => {
    expect(sitePath("/app", "not a url")).toBeNull();
    expect(sitePath("/app", "")).toBeNull();
  });
});
