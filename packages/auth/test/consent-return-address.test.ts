/**
 * Issue #145: how the decision to show the consent page reads a request's return address,
 * and how an address is remembered. The decision itself is tested through the real
 * endpoints in apps/web/test/consent-return-address.test.ts.
 */
import { describe, expect, it } from "vitest";
import { authorizationRedirectUri, returnAddressKey } from "../src/consent-return-address";

describe("authorizationRedirectUri", () => {
  const uri = "http://127.0.0.1:5000/cb";
  it.each([
    ["the query of a GET", { query: { redirect_uri: uri } }],
    ["the body of a POST", { query: {}, body: { redirect_uri: uri } }],
    ["the same one in both", { query: { redirect_uri: uri }, body: { redirect_uri: uri } }],
  ])("reads %s", (_, source) => {
    expect(authorizationRedirectUri(source)).toBe(uri);
  });

  it.each([
    ["two different ones", { query: { redirect_uri: uri }, body: { redirect_uri: `${uri}2` } }],
    ["none", { query: {}, body: {} }],
    ["no query and no body", {}],
    ["an empty one", { query: { redirect_uri: "" } }],
    ["a list", { query: { redirect_uri: [uri, uri] } }],
  ])("knows none when the request names %s, so the page is shown", (_, source) => {
    expect(authorizationRedirectUri(source)).toBeNull();
  });
});

describe("returnAddressKey", () => {
  it.each([
    ["IPv4 loopback", "http://127.0.0.1:53682/callback", "http://127.0.0.1/callback"],
    ["anywhere in 127.0.0.0/8", "http://127.1.2.3:9/cb", "http://127.1.2.3/cb"],
    ["IPv6 loopback", "http://[::1]:8080/cb", "http://[::1]/cb"],
    ["localhost", "http://localhost:3118/callback?x=1", "http://localhost/callback?x=1"],
    ["localhost in capitals", "http://LOCALHOST:3118/cb", "http://localhost/cb"],
  ])("drops the port of %s", (_, uri, key) => {
    expect(returnAddressKey(uri)).toBe(key);
  });

  it("gives every port of one loopback address the same key", () => {
    expect(returnAddressKey("http://127.0.0.1:1/cb")).toBe(
      returnAddressKey("http://127.0.0.1:65535/cb"),
    );
  });

  it.each([
    ["a web address", "https://mallory.example/cb"],
    ["a web address with a port", "https://mallory.example:8443/cb"],
    ["https on this computer (Better Auth matches it exactly)", "https://127.0.0.1:8443/cb"],
    ["a name that only looks local", "http://127.0.0.1.example:80/cb"],
    ["a sub-domain of localhost", "http://app.localhost:3000/cb"],
    ["an app's own scheme", "cursor://anysphere.cursor-mcp/oauth/callback"],
    ["a loopback address with no port", "http://127.0.0.1/callback"],
    ["text that is not a URL", "not a url"],
  ])("keeps %s as given", (_, uri) => {
    expect(returnAddressKey(uri)).toBe(uri);
  });

  it("tells two loopback paths apart", () => {
    expect(returnAddressKey("http://127.0.0.1:5/a")).not.toBe(
      returnAddressKey("http://127.0.0.1:5/b"),
    );
  });
});
