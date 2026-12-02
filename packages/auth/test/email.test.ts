import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "@shoko/config";
import { EmailSendError, sendEmail } from "../src/email";

/**
 * `sendEmail`'s idempotency key (issue #277, review of PR #306, NEW-1): a caller that may
 * send the same message again, after a send whose outcome it cannot know, passes a key, and
 * Resend sends one email per key (24 h). Resend's two 409 answers about a key are told
 * apart; nothing else of the answer body leaves the function.
 */
const config = {
  email: { resendApiKey: "re_test", from: "Shoko <hello@example.test>" },
  emailConsoleFallback: false,
} as unknown as Config;
const message = { to: "alice@corp.example", subject: "S", text: "body" };

afterEach(() => vi.restoreAllMocks());

const headersOf = (call: unknown[]) => new Headers((call[1] as RequestInit).headers);

describe("sendEmail's idempotency key", () => {
  it("sends Idempotency-Key when the message has one, and no such header otherwise", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response('{"id":"e1"}', { status: 200 }));
    await sendEmail(config, { ...message, idempotencyKey: "budget-alert/o/p/u/0" });
    await sendEmail(config, message);
    expect(headersOf(fetchMock.mock.calls[0]!).get("idempotency-key")).toBe("budget-alert/o/p/u/0");
    expect(headersOf(fetchMock.mock.calls[1]!).has("idempotency-key")).toBe(false);
    // The key is a header, not part of the message Resend is asked to send.
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as object;
    expect(Object.keys(body).sort()).toEqual(["from", "subject", "text", "to"]);
  });

  it("names Resend's two 409 answers about a key, and keeps the rest of the body out", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          '{"statusCode":409,"name":"invalid_idempotent_request","message":"Same idempotency key used with a different payload for alice@corp.example"}',
          { status: 409 },
        ),
      )
      .mockResolvedValueOnce(
        new Response('{"statusCode":409,"name":"concurrent_idempotent_requests"}', {
          status: 409,
        }),
      )
      .mockResolvedValueOnce(new Response('{"name":"alice@corp.example"}', { status: 409 }))
      .mockResolvedValueOnce(new Response("not json", { status: 409 }));
    const send = () =>
      sendEmail(config, { ...message, idempotencyKey: "k" }).catch((e: unknown) => e);
    const reused = (await send()) as EmailSendError;
    expect(reused).toBeInstanceOf(EmailSendError);
    expect(reused).toMatchObject({
      status: 409,
      outage: false,
      code: "invalid_idempotent_request",
    });
    expect(reused.message).not.toContain("alice");
    expect(await send()).toMatchObject({ status: 409, code: "concurrent_idempotent_requests" });
    // Any other name, or no JSON, is not passed on.
    const other = (await send()) as EmailSendError;
    expect(other).toMatchObject({ status: 409, code: undefined });
    expect(JSON.stringify(other)).not.toContain("alice");
    expect(await send()).toMatchObject({ status: 409, code: undefined });
  });

  it("leaves other refusals as they were: no code, body discarded", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response('{"name":"validation_error","message":"alice@corp.example"}', {
        status: 422,
      }),
    );
    const refused = (await sendEmail(config, { ...message, idempotencyKey: "k" }).catch(
      (e: unknown) => e,
    )) as EmailSendError;
    expect(refused).toMatchObject({ status: 422, outage: false, code: undefined });
  });
});
