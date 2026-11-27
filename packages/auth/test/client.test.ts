/**
 * The browser auth client never rejects because the server could not be reached: the form
 * that called it gets an error answer it already knows how to show (PR #94 review, L5).
 */
import { describe, expect, it } from "vitest";
import { SERVER_UNREACHABLE, SERVER_UNREACHABLE_MESSAGE, fetchOrUnreachable } from "../src/client";

describe("fetchOrUnreachable", () => {
  it("hands an answer through untouched, whatever its status", async () => {
    const answer = Response.json({ message: "no" }, { status: 500 });
    const seen: unknown[] = [];
    const send = (async (...args: unknown[]) => {
      seen.push(args);
      return answer;
    }) as typeof fetch;
    expect(await fetchOrUnreachable(send, "/api/auth/x", { method: "POST" })).toBe(answer);
    expect(seen).toEqual([["/api/auth/x", { method: "POST" }]]);
  });

  it("turns a request that never arrived into an error answer with its own code", async () => {
    const send = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    const answer = await fetchOrUnreachable(send, "/api/auth/x");
    expect(answer.ok).toBe(false);
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({
      code: SERVER_UNREACHABLE,
      message: SERVER_UNREACHABLE_MESSAGE,
    });
    // Words a person can act on, and nothing of the browser's own error text.
    expect(SERVER_UNREACHABLE_MESSAGE).toBe("Could not reach the server. Try again.");
  });

  it("does the same when sending throws a TypeError at once instead of rejecting", async () => {
    const send = (() => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const answer = await fetchOrUnreachable(send, "/api/auth/x");
    expect(((await answer.json()) as { code: string }).code).toBe(SERVER_UNREACHABLE);
  });

  it("throws on a request that was aborted: nobody is told the server is unreachable", async () => {
    const aborted = new DOMException("The operation was aborted.", "AbortError");
    const send = (async () => {
      throw aborted;
    }) as typeof fetch;
    await expect(fetchOrUnreachable(send, "/api/auth/x")).rejects.toBe(aborted);
  });

  it("throws on any other error: a bug is not reported as a network problem", async () => {
    const bug = new RangeError("Invalid array length");
    const send = (async () => {
      throw bug;
    }) as typeof fetch;
    await expect(fetchOrUnreachable(send, "/api/auth/x")).rejects.toBe(bug);
  });
});
