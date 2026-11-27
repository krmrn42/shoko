/**
 * The browser auth client never rejects because the server could not be reached: the form
 * that called it gets an error answer it already knows how to show (PR #94 review, L5).
 */
import { describe, expect, it } from "vitest";
import {
  SERVER_UNREACHABLE,
  SERVER_UNREACHABLE_MESSAGE,
  OWN_WORDS,
  TOO_MANY_ATTEMPTS,
  fetchOrUnreachable,
  isServerAnswer,
  reasonFor,
  wordsFor,
} from "../src/client";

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

describe("what a person is shown for a failed call", () => {
  const unreachable = {
    code: SERVER_UNREACHABLE,
    status: 503,
    message: SERVER_UNREACHABLE_MESSAGE,
  };
  const refused = { code: "INVITATION_NOT_FOUND", status: 400, message: "Invitation not found!" };
  const unknown4xx = { code: "SOMETHING_NEW", status: 422, message: "A new rule says no" };
  const limited = { status: 429, message: "Too many requests. Please try again later." };
  const ours = {
    code: "TOO_MANY_EMAILS",
    status: 429,
    message: "Too many emails were sent to this address. Try again in an hour.",
  };
  const emailDown = {
    code: "EMAIL_NOT_SENT",
    status: 503,
    message: "We could not send the email. Try again in a minute.",
  };
  const broken = { status: 500, message: "Internal server error" };
  const gateway = { status: 502, message: "Bad Gateway" };
  const silent = { status: 400 };
  const shapeless = { message: "something" };
  const fallback = "Could not sign in. Try again.";

  it("takes only a 4xx for the server's own answer", () => {
    expect([refused, limited, silent, unknown4xx].map((e) => isServerAnswer(e))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    // Made here, not by the server; and a 5xx says nothing about what was done.
    expect([unreachable, broken, gateway, shapeless].map((e) => isServerAnswer(e))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(isServerAnswer({ status: 399 })).toBe(false);
    expect(isServerAnswer({ status: 499 })).toBe(true);
  });

  it("says Better Auth's codes in Shoko's words, never in Better Auth's", () => {
    expect(wordsFor(refused, fallback)).toBe("This invitation is no longer open.");
    expect(
      wordsFor(
        { code: "VALIDATION_ERROR", status: 400, message: "Invalid request body." },
        fallback,
      ),
    ).toBe("Check what you entered and try again.");
    expect(
      wordsFor({ code: "INVALID_EMAIL", status: 400, message: "Invalid email" }, fallback),
    ).toBe("Enter a valid email address.");
    expect(
      wordsFor(
        { code: "PASSWORD_TOO_SHORT", status: 400, message: "Password too short" },
        fallback,
      ),
    ).toBe("Use at least 10 characters for the password.");
    expect(wordsFor(limited, fallback)).toBe(TOO_MANY_ATTEMPTS);
    expect(TOO_MANY_ATTEMPTS).toBe("Too many attempts. Wait a minute and try again.");
    // Every entry of the table is a sentence of ours.
    for (const words of Object.values(OWN_WORDS)) expect(words).toMatch(/^[A-Z].*[.]$/);
  });

  it("lets a form say a code better than the table does", () => {
    const own = { INVITATION_NOT_FOUND: "Ask for a new invitation." };
    expect(wordsFor(refused, fallback, own)).toBe("Ask for a new invitation.");
    expect(reasonFor(refused, own)).toBe("Ask for a new invitation.");
  });

  it("shows what Shoko's server wrote for the person as it is, whatever the status", () => {
    expect(wordsFor(ours, fallback)).toBe(ours.message);
    expect(wordsFor(emailDown, fallback)).toBe(emailDown.message);
    expect(reasonFor(emailDown)).toBe(emailDown.message);
  });

  it("falls back to the server's words for a 4xx code nobody has given words yet", () => {
    expect(wordsFor(unknown4xx, fallback)).toBe("A new rule says no");
    expect(reasonFor(unknown4xx)).toBe("A new rule says no.");
  });

  it("gives the reason as a sentence, or nothing when nothing useful is known", () => {
    expect(reasonFor(unreachable)).toBe("The server could not be reached.");
    expect(reasonFor(refused)).toBe("This invitation is no longer open.");
    expect(reasonFor(limited)).toBe(TOO_MANY_ATTEMPTS);
    expect(reasonFor({ status: 403, message: "  Not yours!  " })).toBe("Not yours!");
    expect([broken, gateway, silent, shapeless].map((e) => reasonFor(e))).toEqual(["", "", "", ""]);
  });

  it("never shows a server's text for a failure that is not its answer", () => {
    expect(wordsFor(unreachable, fallback)).toBe("Could not reach the server. Try again.");
    for (const error of [broken, gateway, silent, shapeless, { status: 400, message: "" }]) {
      expect(wordsFor(error, fallback)).toBe(fallback);
    }
  });
});
