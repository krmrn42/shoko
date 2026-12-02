/**
 * D32's invariant for the spending-limit email, per owner and period, over every sequence
 * of up to 4 send outcomes (review of PR #306, NEW-3):
 *
 *   At most one email is delivered, and one is delivered if Resend is healthy within the
 *   key's life. A new key is used only when every send under the current key was answered
 *   with an error that means "not taken".
 *
 * The real `sendOneAlert` (the state machine `sendBudgetAlerts` runs per owner) and the real
 * `sendEmail` run against a fake Resend that keeps idempotency keys as Resend documents
 * them (https://resend.com/docs/dashboard/emails/idempotency-keys): a key is kept 24 hours;
 * the same key with the same body gets the first answer and sends nothing; the same key with
 * another body gets 409 `invalid_idempotent_request`. The owner's row is kept in memory; the
 * SQL around it is covered by `budget-alert.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "@shoko/auth/email";
import type { Config } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import {
  CLAIM_LEASE_MS,
  KEY_REUSE_LIMIT_MS,
  sendOneAlert,
  type AlertKeyState,
  type AlertRowStore,
} from "../src/budget-alert-send";

/** What happens to one send. */
const OUTCOMES = [
  /** Resend handles it and its answer arrives. */
  "answered",
  /** Resend handles it, and the answer is lost (the 10 s timeout fires). */
  "answer-lost",
  /** The request never reaches Resend. */
  "not-reached",
  /** Resend answers 429, 503 or 422 without handling it. */
  "429",
  "503",
  "422",
  /**
   * The numbers in the email changed before this send, then Resend handles it: a key it
   * already has with the earlier body gets 409 `invalid_idempotent_request`; a new key is
   * delivered.
   */
  "409-other-body",
  /** Resend answers 409 `concurrent_idempotent_requests` without handling it. */
  "409-in-progress",
  /** Resend handles it and answers, but the worker stops before it records the answer. */
  "worker-stopped",
] as const;
type Outcome = (typeof OUTCOMES)[number];

const MINUTE = 60_000;
const T0 = new Date("2026-12-01T10:00:00Z");
const config = {
  email: { resendApiKey: "re_fake", from: "Shoko <hello@stillshoko.com>" },
  emailConsoleFallback: false,
} as unknown as Config;
const logger = createLogger("test", "error", {}, () => {});

class WorkerStopped extends Error {}

afterEach(() => vi.unstubAllGlobals());

interface Run {
  delivered: number;
  requests: number;
  keys: string[];
  sent: boolean;
  /** Ticks past the sequence until Resend's healthy answer ended it. */
  healthyTicks: number;
  /** The first send's start to the last, in ms. */
  span: number;
}

/** One owner's email through `outcomes`, then healthy ticks until it is done (at most 3). */
async function run(outcomes: readonly Outcome[]): Promise<Run> {
  // Resend, as its docs describe idempotency keys.
  const keys = new Map<string, string>();
  let delivered = 0;
  let requests = 0;
  const keysSeen: string[] = [];
  let next: Outcome = "answered";
  let stopped = false;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    requests++;
    const body = String(init.body);
    const key = new Headers(init.headers).get("idempotency-key")!;
    keysSeen.push(key);
    const handle = (): Response => {
      const known = keys.get(key);
      if (known === undefined) {
        keys.set(key, body);
        delivered++;
        return new Response('{"id":"e1"}', { status: 200 });
      }
      return known === body
        ? new Response('{"id":"e1"}', { status: 200 })
        : new Response('{"statusCode":409,"name":"invalid_idempotent_request"}', { status: 409 });
    };
    switch (next) {
      case "not-reached":
        return Promise.reject(new TypeError("fetch failed"));
      case "429":
      case "503":
      case "422":
        return Promise.resolve(new Response("{}", { status: Number(next) }));
      case "409-in-progress":
        return Promise.resolve(
          new Response('{"statusCode":409,"name":"concurrent_idempotent_requests"}', {
            status: 409,
          }),
        );
      case "answer-lost":
        handle();
        return Promise.reject(
          new DOMException("The operation was aborted due to timeout", "TimeoutError"),
        );
      case "worker-stopped":
        stopped = true;
        return Promise.resolve(handle());
      default:
        return Promise.resolve(handle());
    }
  });

  // The owner's `budget_alerts` row.
  const row: AlertKeyState & { sentAt: Date | null; nextAttemptAt: Date } = {
    attempt: 0,
    keyUsedAt: null,
    keyMaybeTaken: false,
    sending: false,
    sentAt: null,
    nextAttemptAt: T0,
  };
  const store: AlertRowStore = {
    claim: async (now) => {
      if (row.sentAt || row.nextAttemptAt > now) return null;
      row.nextAttemptAt = new Date(now.getTime() + CLAIM_LEASE_MS);
      const { attempt, keyUsedAt, keyMaybeTaken, sending } = row;
      return { attempt, keyUsedAt, keyMaybeTaken, sending };
    },
    save: async (values) => {
      // A stopped worker writes nothing after its request.
      if (stopped) throw new WorkerStopped();
      Object.assign(row, values);
      return true;
    },
  };

  let bodyVersion = 0;
  let t = T0;
  const tick = async (outcome: Outcome) => {
    // The first tick at which the owner is due.
    t = new Date(Math.max(t.getTime(), row.nextAttemptAt.getTime()));
    next = outcome;
    stopped = false;
    if (outcome === "409-other-body") bodyVersion++;
    const before = requests;
    await sendOneAlert({
      store,
      clock: () => t,
      logger,
      organizationId: "org",
      send: (attempt) =>
        sendEmail(config, {
          to: "owner@example.test",
          subject: "S",
          text: `numbers v${bodyVersion}`,
          idempotencyKey: `shoko-budget-alert/org/p/u/${attempt}`,
        }),
    }).catch((e: unknown) => {
      if (!(e instanceof WorkerStopped)) throw e;
    });
    // Every tick the owner is due makes exactly one request.
    expect(requests - before).toBe(1);
    expect(delivered).toBeLessThanOrEqual(1);
    t = new Date(t.getTime() + 5 * MINUTE);
  };

  for (const outcome of outcomes) {
    if (row.sentAt) break;
    await tick(outcome);
  }
  let healthyTicks = 0;
  while (!row.sentAt && healthyTicks < 3) {
    await tick("answered");
    healthyTicks++;
  }
  return {
    delivered,
    requests,
    keys: keysSeen,
    sent: row.sentAt !== null,
    healthyTicks,
    span: t.getTime() - T0.getTime(),
  };
}

function* sequences(maxLength: number): Generator<Outcome[]> {
  for (let length = 1; length <= maxLength; length++) {
    const indexes = new Array<number>(length).fill(0);
    for (;;) {
      yield indexes.map((i) => OUTCOMES[i]!);
      let p = length - 1;
      while (p >= 0 && ++indexes[p]! === OUTCOMES.length) indexes[p--] = 0;
      if (p < 0) break;
    }
  }
}

describe("the spending-limit email's key, over every sequence of send outcomes (D32)", () => {
  it("delivers at most one email for every sequence of up to 4 outcomes, and exactly one once Resend is healthy", async () => {
    let count = 0;
    const failures: string[] = [];
    for (const seq of sequences(4)) {
      count++;
      const r = await run(seq);
      // Every sequence here ends inside the key's life, so none may end unsent.
      expect(r.span).toBeLessThan(KEY_REUSE_LIMIT_MS);
      if (r.delivered !== 1 || !r.sent || r.healthyTicks > 1) {
        failures.push(
          `${seq.join(" > ")}: ${r.delivered} delivered, ${r.sent ? "done" : "not done"} after ${r.healthyTicks} healthy ticks`,
        );
      }
    }
    expect(count).toBe(9 + 9 ** 2 + 9 ** 3 + 9 ** 4);
    expect(failures).toEqual([]);
  }, 120_000);

  // Review NEW-3 (proof at 3c85360): the repeat of a lost answer got an HTTP error, and the
  // next attempt moved to a new key, so Resend delivered a second email.
  it("NEW-3: answer lost, then 503 (or 429, 422) on the repeat, then healthy: one email, one key", async () => {
    for (const second of ["503", "429", "422"] as const) {
      const r = await run(["answer-lost", second]);
      expect(r.delivered, second).toBe(1);
      expect(new Set(r.keys), second).toEqual(new Set(["shoko-budget-alert/org/p/u/0"]));
    }
  });

  it("moves to a new key when every send under the current one was answered 'not taken'", async () => {
    const r = await run(["503", "429", "422"]);
    expect(r.delivered).toBe(1);
    expect(r.keys.map((k) => k.slice(-1))).toEqual(["0", "1", "2", "3"]);
  });

  it("a worker that stopped after Resend took the email: the same key, no second email", async () => {
    const r = await run(["worker-stopped", "503"]);
    expect(r.delivered).toBe(1);
    expect(new Set(r.keys).size).toBe(1);
  });
});
