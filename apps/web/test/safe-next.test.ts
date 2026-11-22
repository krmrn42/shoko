/** Security review L1: the post-sign-in redirect must stay on this site. */
import { describe, expect, it } from "vitest";
import { safeNext } from "../lib/safe-next";

const ORIGIN = "https://stillshoko.com";

describe("safeNext", () => {
  it.each([
    "/\\evil.example",
    "/\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/ \t/evil.example".replace(" ", ""),
    "/%09/evil.example",
    "/%5Cevil.example",
    "/%5cevil.example",
    "/%0a/evil.example",
    "//evil.example",
    "///evil.example",
    "https://evil.example",
    "http:/evil.example",
    "javascript:alert(1)",
    "evil.example",
    "\\\\evil.example",
    "/\u0000/evil.example",
    "/\u007f/evil.example",
    "",
    "/".padEnd(2001, "a"),
  ])("refuses %j", (value) => {
    expect(safeNext(value, ORIGIN)).toBe("/app");
  });

  it("refuses missing values", () => {
    expect(safeNext(null, ORIGIN)).toBe("/app");
    expect(safeNext(undefined, ORIGIN, "/fallback")).toBe("/fallback");
  });

  it.each([
    ["/app", "/app"],
    ["/app/libraries?tab=1#x", "/app/libraries?tab=1#x"],
    ["/accept-invitation/abc", "/accept-invitation/abc"],
    ["/app/../app/settings", "/app/settings"],
    ["/consent?client_id=a%2Fb", "/consent?client_id=a%2Fb"],
  ])("keeps %j", (value, expected) => {
    expect(safeNext(value, ORIGIN)).toBe(expected);
  });

  it("whatever it returns resolves to the configured origin in a browser's URL parser", () => {
    for (const value of ["/\\evil.example", "/\t/evil.example", "/app", "//x"]) {
      expect(new URL(safeNext(value, ORIGIN), ORIGIN).origin).toBe(ORIGIN);
    }
  });
});
