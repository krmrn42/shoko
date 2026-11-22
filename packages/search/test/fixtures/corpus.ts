/**
 * A small mixed code + prose corpus for the live suite (about 30 files, ~35 KB, so a full
 * index costs about 12k embedding tokens). Facts the assertions rely on are marked.
 */
import type { IndexableDocument } from "../../src/index";

const doc = (path: string, content: string, title?: string): IndexableDocument => ({
  sourceId: `fixture:${path}`,
  path,
  title: title ?? path.split("/").pop()!,
  url: `https://example.test/repo/blob/main/${path}`,
  content,
  updatedAt: new Date("2026-11-01T00:00:00Z"),
});

const runbook = `# Database failover

This runbook covers what to do when the primary Postgres instance stops responding.

## Symptoms

- API requests fail with connection timeouts.
- The health dashboard shows replication lag climbing without bound.

## Steps

1. Confirm the primary is really down: check the cloud console for the instance state.
2. Promote the standby replica with \`pg_ctl promote\` on the replica host.
3. Point the application at the new primary by updating the DATABASE_URL secret.
4. Restart the API deployment so every pod picks up the new connection string.
5. Open an incident ticket and page the on-call engineer.

## After the incident

Rebuild a fresh replica from the new primary and write a short postmortem.
`;

const onboarding = `# Onboarding

Welcome to the team! In your first week:

- Get access to GitHub, the cloud console and the on-call rota.
- Pair with a teammate on a small bug fix.
- Read the architecture overview and the coding guidelines.

Expense policy: you can claim one book per month up to forty dollars.
Holidays are booked in the HR system at least two weeks ahead.
`;

const guidelines = `# Coding guidelines

Use TypeScript strict mode everywhere. Prefer small pure functions.

## Errors

Never swallow exceptions. Log them with context and rethrow or return a typed error.

## Naming

Functions are verbs: parseConfig, loadUser. Types are nouns: UserRecord.

## Tests

Every bug fix ships with a regression test. Snapshot tests are discouraged.
`;

const retry = `import { setTimeout as sleep } from "node:timers/promises";

export interface RetryOptions {
  attempts: number;
  baseDelayMs: number;
}

/** Retry an async operation with exponential backoff and full jitter. */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < opts.attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const delay = Math.random() * opts.baseDelayMs * 2 ** attempt;
      await sleep(delay);
    }
  }
  throw lastError;
}
`;

const rateLimiter = `/**
 * Token bucket rate limiter. Each key gets \`capacity\` tokens that refill at
 * \`refillPerSecond\`. TODO: share state across instances via Redis.
 */
export class TokenBucket {
  private buckets = new Map<string, { tokens: number; updated: number }>();

  constructor(
    private capacity: number,
    private refillPerSecond: number,
  ) {}

  take(key: string, now = Date.now()): boolean {
    const b = this.buckets.get(key) ?? { tokens: this.capacity, updated: now };
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.updated) / 1000) * this.refillPerSecond);
    b.updated = now;
    this.buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}
`;

const pyIngest = `"""Nightly ingestion job: pull invoices from the billing API and store them."""
import os
import requests

API = os.environ.get("BILLING_API", "https://billing.example.test")


def fetch_invoices(since):
    # TODO handle pagination beyond the first page
    response = requests.get(f"{API}/invoices", params={"since": since}, timeout=30)
    response.raise_for_status()
    return response.json()["invoices"]


def main():
    invoices = fetch_invoices("2026-01-01")
    print(f"fetched {len(invoices)} invoices")


if __name__ == "__main__":
    main()
`;

const goServer = `package main

import (
	"fmt"
	"log"
	"net/http"
)

func healthHandler(w http.ResponseWriter, r *http.Request) {
	fmt.Fprintln(w, "ok")
}

func main() {
	http.HandleFunc("/healthz", healthHandler)
	log.Println("listening on :8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}
`;

const adr = (n: number, title: string, body: string) =>
  doc(
    `docs/adr/${String(n).padStart(4, "0")}-${title.toLowerCase().replace(/\s+/g, "-")}.md`,
    `# ADR ${n}: ${title}\n\nStatus: accepted\n\n${body}\n`,
    `ADR ${n}: ${title}`,
  );

const handlers = Array.from({ length: 8 }, (_, i) =>
  doc(
    `src/handlers/handler${i}.ts`,
    [
      `import { withRetry } from "../lib/retry";`,
      ``,
      `/** Handler ${i}: loads resource kind ${i} and returns it as JSON. */`,
      `export async function handle${i}(id: string): Promise<Response> {`,
      `  const row = await withRetry(() => db.load${i}(id), { attempts: 3, baseDelayMs: 50 });`,
      `  if (!row) return new Response("not found", { status: 404 });`,
      `  return Response.json(row);`,
      `}`,
      ``,
    ].join("\n"),
  ),
);

/** A long file so grep/read cross chunk boundaries. Line 137 holds a marker. */
const changelog = Array.from({ length: 220 }, (_, i) =>
  i === 136
    ? "- 2026-05-17: fixed the Unicorn Overflow bug in the scheduler (marker line 137)"
    : `- 2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}: routine dependency update number ${i + 1}`,
).join("\n");

export const FIXTURE: IndexableDocument[] = [
  doc(
    "README.md",
    "# Example service\n\nA demo service used by Shoko's live tests.\n\nRun `pnpm dev` to start it.\n",
    "Example service",
  ),
  doc("docs/runbooks/database-failover.md", runbook, "Database failover runbook"),
  doc("docs/onboarding.md", onboarding, "Onboarding"),
  doc("docs/coding-guidelines.md", guidelines, "Coding guidelines"),
  doc("CHANGELOG.md", `${changelog}\n`, "Changelog"),
  doc("src/lib/retry.ts", retry),
  doc("src/lib/rate-limit.ts", rateLimiter),
  doc("jobs/ingest_invoices.py", pyIngest),
  doc("cmd/server/main.go", goServer),
  doc("src/windows.txt", "first line\r\nsecond line with CRLF\r\nthird\r\n"),
  doc("src/empty.ts", ""),
  adr(
    1,
    "Use Postgres",
    "We store all relational data in Postgres because the team knows it well.",
  ),
  adr(2, "Deploy on Cloud Run", "Services scale to zero to keep idle cost near zero."),
  adr(3, "Search with turbopuffer", "One namespace per library keeps tenants isolated."),
  adr(4, "Embeddings via Voyage", "voyage-4-lite at 512 dimensions balances quality and cost."),
  ...handlers,
  doc(
    "notes/meeting-2026-10-02.md",
    "# Weekly sync\n\n- Agreed to freeze deploys during the holiday week.\n- Alice owns the billing migration.\n",
    "Weekly sync 2026-10-02",
  ),
  doc(
    "notes/meeting-2026-10-09.md",
    "# Weekly sync\n\n- Billing migration slipped one week.\n- Bob will draft the incident review template.\n",
    "Weekly sync 2026-10-09",
  ),
  doc("notes/Ideas.MD", "# Ideas\n\nA dark mode for the dashboard. Keyboard shortcuts.\n", "Ideas"),
];
