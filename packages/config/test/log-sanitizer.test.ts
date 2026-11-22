/** Security review I7: what errors may say in a production log. */
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logger";
import { redactText, sanitizeError } from "../src/log-sanitizer";

function capture(redact: boolean) {
  const lines: string[] = [];
  const logger = createLogger("test", "debug", {}, (l) => lines.push(l), { redact });
  return { logger, text: () => lines.join("\n") };
}

const SECRETS = [
  "alice@corp.example",
  "s3cret-param",
  "/accept-invitation/inv123",
  "token=abc123",
  "TOP SECRET DOCUMENT TEXT",
  "(?i)password\\s*=",
];

class ApiError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`${status} ${body}`);
    this.name = "BadRequestError";
  }
}

function errors(): Error[] {
  const query = new Error(
    'Failed query: insert into "users" ("id", "email") values ($1, $2)\nparams: u1,alice@corp.example,s3cret-param',
  );
  query.name = "DrizzleQueryError";
  (query as Error & { cause?: unknown }).cause = Object.assign(
    new Error('duplicate key value violates unique constraint "users_email_unique"'),
    { code: "23505", detail: "Key (email)=(alice@corp.example) already exists." },
  );
  const embed = new ApiError(
    400,
    '{"detail":"input too long","input":"TOP SECRET DOCUMENT TEXT (?i)password\\s*="}',
  );
  const tpuf = new ApiError(400, 'invalid regex "(?i)password\\s*=" for filter on content');
  const link = new Error(
    "could not send to alice@corp.example: https://stillshoko.com/accept-invitation/inv123 and https://stillshoko.com/api/auth/verify-email?token=abc123",
  );
  return [query, embed, tpuf, link];
}

describe("production logs (redact on)", () => {
  it("never contain bound parameters, response bodies, patterns, emails or links", () => {
    const { logger, text } = capture(true);
    for (const error of errors()) logger.error("failed", { error });
    // A message string has lost its status, so only parameters, emails and links can be
    // recognised in it: code logs the Error itself (dashboard runAction does).
    for (const error of [errors()[0]!, errors()[3]!]) {
      logger.warn("failed as text", { error: error.message });
      logger.info(`message with ${error.message}`);
    }
    const out = text();
    for (const secret of SECRETS) expect(out).not.toContain(secret);
    // Still useful: what failed, where, and the database's own reason.
    expect(out).toContain("DrizzleQueryError");
    expect(out).toContain('insert into \\"users\\"');
    expect(out).toContain("users_email_unique");
    expect(out).toContain("23505");
    expect(out).toContain("BadRequestError (HTTP 400)");
    expect(out).toContain("https://stillshoko.com/[redacted]");
    expect(out).toContain('"stack":"DrizzleQueryError: Failed query');
    expect(out).toContain("\\n    at ");
  });

  it("drops every property but name, message, code, status, stack and cause", () => {
    const error = Object.assign(new Error("boom"), {
      request: { body: "TOP SECRET DOCUMENT TEXT" },
      response: { data: "alice@corp.example" },
      config: { headers: { authorization: "Bearer token=abc123" } },
    });
    const safe = sanitizeError(error) as unknown as Record<string, unknown>;
    expect(Object.keys(safe).sort()).toEqual(["message", "name", "stack"]);
    expect(JSON.stringify(safe)).not.toContain("SECRET");
  });

  it("redacts free text", () => {
    expect(redactText("mail bob@x.example see https://a.example/p?q=1 or https://a.example/")).toBe(
      "mail [email] see https://a.example/[redacted] or https://a.example",
    );
  });
});

describe("development logs (redact off)", () => {
  it("keep the full error for debugging", () => {
    const { logger, text } = capture(false);
    logger.error("failed", { error: errors()[0] });
    expect(text()).toContain("s3cret-param");
  });
});
