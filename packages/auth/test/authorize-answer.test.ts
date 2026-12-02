/**
 * Issue #113: how the rule for `/oauth2/authorize` reads an answer: where it sends the
 * browser, whether that leaves the site, and which error code Shoko's page may name. The
 * rule itself is tested through the real endpoints in authorize-errors.test.ts.
 */
import { describe, expect, it } from "vitest";
import { authorizeAnswer, errorCodeOf, leavesSite } from "../src/authorize-answer";

const WEB = "https://stillshoko.com";

describe("authorizeAnswer", () => {
  it("reads a redirect's Location and a JSON answer's url", () => {
    const redirect = { headers: new Headers({ location: "https://a.example/cb?error=x" }) };
    expect(authorizeAnswer(redirect)).toEqual({ url: "https://a.example/cb?error=x", json: false });
    expect(authorizeAnswer({ redirect: true, url: "https://a.example/cb" })).toEqual({
      url: "https://a.example/cb",
      json: true,
    });
  });

  it.each([
    ["nothing", undefined],
    ["a string", "https://a.example"],
    ["headers without a Location", { headers: new Headers() }],
    ["headers that are not Headers", { headers: { location: "https://a.example" } }],
    ["a url without redirect", { url: "https://a.example" }],
    ["redirect with no url", { redirect: true }],
    ["an empty url", { redirect: true, url: "" }],
  ])("sends nowhere for %s", (_what, returned) => {
    expect(authorizeAnswer(returned)).toBeNull();
  });
});

describe("leavesSite", () => {
  it.each([
    ["the error page", `${WEB}/auth-error?error=x`, false],
    ["a path on the site", "/consent?x=1", false],
    ["another origin", "https://mallory.example/cb", true],
    ["the site over http", "http://stillshoko.com/cb", true],
    ["the site on another port", "https://stillshoko.com:8443/cb", true],
    ["a subdomain", "https://www.stillshoko.com/cb", true],
    ["loopback", "http://127.0.0.1:5000/callback", true],
    ["a private-use scheme", "cursor://anysphere.cursor-mcp/oauth/callback", true],
    ["an address that does not parse", "http://[::1/cb", true],
  ])("%s", (_what, url, leaves) => {
    expect(leavesSite(url, WEB)).toBe(leaves);
  });
});

describe("errorCodeOf", () => {
  it.each([
    ["the query", "https://a.example/cb?error=invalid_scope&state=s", "invalid_scope"],
    [
      "the fragment",
      "https://a.example/cb#error=unsupported_response_type",
      "unsupported_response_type",
    ],
    [
      "the last one, which Better Auth appended after the registered address's own",
      "https://a.example/cb?error=made_up&error=invalid_request",
      "invalid_request",
    ],
    [
      "the query before the fragment",
      "https://a.example/cb?error=login_required#error=x",
      "login_required",
    ],
  ])("reads %s", (_what, url, code) => {
    expect(errorCodeOf(url)).toBe(code);
  });

  it.each([
    ["no error", "https://a.example/cb?code=abc"],
    ["markup", "https://a.example/cb?error=%3Cb%3Ex%3C%2Fb%3E"],
    ["spaces", "https://a.example/cb?error=not+a+code"],
    ["capitals", "https://a.example/cb?error=Invalid_Scope"],
    ["a very long word", `https://a.example/cb?error=${"a".repeat(65)}`],
    ["an empty error", "https://a.example/cb?error="],
    ["an address that does not parse", "not a url"],
  ])("names invalid_request for %s, never the request's text", (_what, url) => {
    expect(errorCodeOf(url)).toBe("invalid_request");
  });
});
