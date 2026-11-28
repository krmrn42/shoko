/**
 * Issue #99: which client an authorization request is for, as the decision to show the
 * consent page reads it. The decision itself is tested through the real endpoints in
 * apps/web/test/consent-several-organizations.test.ts.
 */
import { describe, expect, it } from "vitest";
import { authorizationClientId } from "../src/consent-choice";

describe("authorizationClientId", () => {
  it.each([
    ["the query of a GET", { query: { client_id: "a" } }, "a"],
    ["the body of a POST", { query: {}, body: { client_id: "a" } }, "a"],
    ["the same one in both", { query: { client_id: "a" }, body: { client_id: "a" } }, "a"],
    [
      "a continuation's query, whatever else its body holds",
      { query: { client_id: "a" }, body: { email: "x" } },
      "a",
    ],
  ])("reads %s", (_, source, expected) => {
    expect(authorizationClientId(source)).toBe(expected);
  });

  it.each([
    ["two different ones", { query: { client_id: "a" }, body: { client_id: "b" } }],
    ["none", { query: {}, body: {} }],
    ["no query and no body", {}],
    ["an empty one", { query: { client_id: "" } }],
    ["a list", { query: { client_id: ["a", "b"] } }],
    ["a number", { body: { client_id: 7 } }],
    ["a query that is not an object", { query: "client_id=a" }],
  ])("knows none when the request names %s, so the page is shown", (_, source) => {
    expect(authorizationClientId(source)).toBeNull();
  });
});
