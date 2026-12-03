/** Security review I7: what errors may say in a production log. */
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logger";
import { REDACT_WINDOW, redactText, sanitizeError, stripQueryParams } from "../src/log-sanitizer";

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
  it("keep the full error for debugging, except a failed query's bound parameters", () => {
    const { logger, text } = capture(false);
    logger.error("failed", { error: errors()[0] });
    expect(text()).toContain("Failed query: insert into");
    expect(text()).toContain("users_email_unique");
    expect(text()).not.toContain("s3cret-param");
  });
});

// Third review of issue #62, R1: a failed `insert into "users"` carries a name and an
// address. Development and staging logs are logs too.
describe("the bound parameters of a failed query, with redaction off", () => {
  const failed = (cause?: Error) =>
    Object.assign(
      new Error(
        'Failed query: insert into "users" ("id", "name", "email") values ($1, $2, $3)\nparams: u1,Race One\nSecond Line,race1@gmail.com',
        cause ? { cause } : undefined,
      ),
      { name: "DrizzleQueryError", params: ["u1", "Race One", "race1@gmail.com"] },
    );

  it("never reach the log: not in the message, the stack, the cause, a string field or the line itself", () => {
    const { logger, text } = capture(false);
    logger.error("Failed to create user", { error: failed() });
    logger.error("Failed to create user", {
      error: new Error("wrapped", { cause: failed(new Error("duplicate key value")) }),
    });
    logger.warn(String(failed().message));
    logger.info("note", { detail: failed().message, nested: { kept: "as it is" } });
    for (const secret of ["Race One", "Second Line", "race1@gmail.com"]) {
      expect(text()).not.toContain(secret);
    }
    // What helps debugging stays: the statement, the frames, the cause.
    expect(text()).toContain('insert into \\"users\\"');
    expect(text()).toContain("params: [redacted]");
    expect(text()).toContain("duplicate key value");
    expect(text()).toMatch(/\\n\s+at /);
    expect(text()).toContain("as it is");
  });

  it("leave every other error as it was", () => {
    const { logger, text } = capture(false);
    logger.error("boom", { error: new Error("could not reach alice@corp.example") });
    expect(text()).toContain("could not reach alice@corp.example");
  });

  // Fourth review, F6.
  it("are stripped wherever the error sits: nested objects, arrays, and Postgres's own detail", () => {
    const { logger, text } = capture(false);
    const detail = "Key (email)=(race1@gmail.com) already exists.";
    logger.error("nested", { ctx: { error: failed(), deeper: { list: [failed(), "kept text"] } } });
    logger.error("listed", { errors: [failed(), new Error("plain")] });
    logger.error("postgres", {
      detail,
      pg: { detail, more: "Failing row contains (u1, Race One, race1@gmail.com, f)." },
      fk: 'Key (user_id)=(Race One) is not present in table "users".',
    });
    for (const secret of ["Race One", "Second Line", "race1@gmail.com"]) {
      expect(text()).not.toContain(secret);
    }
    expect(text()).toContain("Key (email)=([redacted]) already exists.");
    expect(text()).toContain("Failing row contains ([redacted])");
    expect(text()).toContain("kept text");
    expect(text()).toContain("plain");
    // Too deep to walk is not printed raw.
    let deep: Record<string, unknown> = { error: failed() };
    for (let i = 0; i < 10; i++) deep = { deep };
    logger.error("deep", deep);
    expect(text()).not.toContain("race1@gmail.com");
  });

  it("a message that merely says 'params:' keeps the rest of its line, and other values keep their type", () => {
    const { logger, text } = capture(false);
    const when = new Date("2026-11-26T00:00:00.000Z");
    logger.info("request params: page=2, size=50; next step follows", {
      note: "params: a=1, b=2 and then more words",
      when,
      count: 3,
      ok: true,
      nothing: null,
    });
    const line = JSON.parse(text()) as Record<string, unknown>;
    expect(line.message).toBe("request params: page=2, size=50; next step follows");
    expect(line.note).toBe("params: a=1, b=2 and then more words");
    expect(line.when).toBe(when.toISOString());
    expect(line).toMatchObject({ count: 3, ok: true, nothing: null });
  });
});

describe("source credentials (D25, issue #30)", () => {
  const TOKENS = [
    "fko_" + "a".repeat(43),
    "fkr_" + "b".repeat(43),
    "fkc_" + "c".repeat(32),
    "ghs_" + "D".repeat(36),
    "ghu_" + "E".repeat(36),
    "ntn_" + "F".repeat(40),
    "lin_oauth_" + "0".repeat(40),
    "shk_" + "G".repeat(40),
    "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhdGxhc3NpYW4ifQ.c2lnbmF0dXJlLXNpZ25hdHVyZQ",
    "opaque-refresh-token-without-a-prefix",
    "the-client-secret-value",
  ];

  it("redacts tokens by shape, by OAuth parameter name and in Authorization values", () => {
    const [access, refresh, code, ghs, ghu, ntn, lin, shk, jwt, opaque, secret] = TOKENS;
    const text = [
      `provider said: {"error":"invalid_grant","refresh_token":"${opaque}","access_token": "${access}"}`,
      `POST body grant_type=refresh_token&refresh_token=${opaque}&client_secret=${secret}`,
      `callback ?code=${code}&state=abcDEF123456 failed`,
      `sent Authorization: Bearer ${jwt} and authorization: Basic c2hva286c2VjcmV0`,
      `seen ${refresh} ${ghs} ${ghu} ${ntn} ${lin} ${shk}`,
    ].join("\n");
    const out = redactText(text);
    for (const token of TOKENS) expect(out).not.toContain(token);
    expect(out).not.toContain("abcDEF123456");
    expect(out).not.toContain("c2hva286c2VjcmV0");
    // What says which request failed survives.
    expect(out).toContain("invalid_grant");
    expect(out).toContain("grant_type=refresh_token");
    expect(out).toContain("Bearer [redacted]");
  });

  it("replaces a string under a secret's field name, at any depth, and keeps the rest", () => {
    const { logger, text } = capture(true);
    const [access, , , , , , , , , opaque, secret] = TOKENS;
    logger.error("refresh failed", {
      connectionId: "c-1",
      refreshToken: opaque,
      nested: { client_secret: secret, authorization: `Bearer ${access}`, attempts: 2 },
      tokensPerMinute: 10_000,
      hasCredential: true,
      error: new Error(`token endpoint echoed refresh_token=${opaque}`),
    });
    const entry = JSON.parse(text()) as Record<string, unknown>;
    for (const token of TOKENS) expect(text()).not.toContain(token);
    expect(entry).toMatchObject({
      connectionId: "c-1",
      refreshToken: "[redacted]",
      nested: { client_secret: "[redacted]", authorization: "[redacted]", attempts: 2 },
      tokensPerMinute: 10_000,
      hasCredential: true,
    });
  });

  it("leaves ordinary text alone", () => {
    const plain = "sync of library 42 finished: 3 documents, status ready, code path ok";
    expect(redactText(plain)).toBe(plain);
  });
});

// Issue #343: anyone could make Better Auth log a `callbackURL` of any length, and the
// redaction of it took time in the square of its length (5 s at 60 KB) on `web`.
describe("long input (issue #343)", () => {
  const fill = (unit: string, length: number) =>
    unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
  const elapsed = (run: () => unknown) => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };
  // The slowest the window can be: whitespace at its very end keeps the whole of it.
  const fullWindow = (unit: string, length: number) =>
    fill(unit, REDACT_WINDOW - 1) + " " + fill(unit, length - REDACT_WINDOW);

  it.each([1_000_000, 10_000_000])("redactText takes under 50 ms at %i characters", (length) => {
    const inputs = ["a", "a.", "eyJ-", "_eyJ", "Bearer "].flatMap((unit) => [
      fill(unit, length),
      fullWindow(unit, length),
    ]);
    inputs.push("https://evil.example/" + fill("a", length));
    inputs.push("https://evil.example/" + fullWindow("a", length));
    for (const input of inputs) {
      expect(input.length).toBeGreaterThanOrEqual(length);
      expect(elapsed(() => redactText(input))).toBeLessThan(50);
    }
  });

  it("stripQueryParams takes under 50 ms at 1 MB", () => {
    const units = ["Key (", "Failing row contains (", "Failed query: ", "Key (a)=(", "Key (a)"];
    // Many short lines (review of #349, Low 2): only a line that can hold a detail is read.
    units.push("\n", "a)\n", "Key (\n", "Key ()\n", ")\n", "Failing row contains (\n");
    for (const unit of units) {
      for (const input of [fill(unit, 1_000_000), fill(unit, 1_000_000) + ") already exists"]) {
        expect(elapsed(() => stripQueryParams(input))).toBeLessThan(50);
      }
    }
  });

  // A detail on every line is read line by line: linear, with room for a slow runner.
  it("stripQueryParams takes under 100 ms at 1 MB of lines that each hold a detail", () => {
    for (const unit of ["Key (a)=(b) already exists\n", "Failing row contains (a)\n"]) {
      expect(elapsed(() => stripQueryParams(fill(unit, 1_000_000)))).toBeLessThan(100);
    }
  });

  it("writes Better Auth's two origin-check lines for a 1 MB callbackURL in under 100 ms", () => {
    const lines: string[] = [];
    const logger = createLogger("auth", "info", {}, (l) => lines.push(l), { redact: true });
    const url = "https://evil.example/" + fill("a", 1_000_000);
    const took = elapsed(() => {
      // better-auth 1.7.27, dist/api/middlewares/origin-check.mjs:56-57.
      logger.error(`Invalid callbackURL: ${url}`);
      logger.info(`If it's a valid URL, please add ${url} to trustedOrigins in your auth config\n`);
    });
    expect(took).toBeLessThan(100);
    expect(lines).toHaveLength(2);
    const messages = lines.map((l) => (JSON.parse(l) as { message: string }).message);
    expect(messages[0]).toBe("Invalid callbackURL: [cut]");
    expect(messages[1]).toBe("If it's a valid URL, please add [cut]");
  });

  // Every secret's own characters are Z, which nothing else in these inputs holds.
  const SECRETS = [
    ...["ghp_", "gho_", "ghs_", "ghu_", "ghr_", "github_pat_", "ntn_", "secret_"].map(
      (prefix) => prefix + "Z".repeat(40),
    ),
    ...["lin_api_", "lin_oauth_", "shk_", "fko_", "fkr_", "fkc_"].map((p) => p + "Z".repeat(43)),
    "eyJZZZZZZZZZZZ.ZZZZZZZZZZZZZZ.ZZZZZZZZZZZZZZ",
    "ZZZZZZZZ.ZZZZ@ZZZZZZZZ.example",
    "Bearer ZZZZZZZZZZZZZZZZZZZZ",
    "Authorization: Basic ZZZZZZZZZZZZZZZZ",
    "access_token=ZZZZZZZZZZZZ&state=ZZZZZZZZ",
    "?code=ZZZZZZZZZZ",
    '{"refresh_token": "ZZZZ ZZZZ ZZZZ ZZZZ"}',
    '{"client_secret":"ZZ\\"ZZZZ ZZ\\\\"}',
    "https://stillshoko.com/accept-invitation/ZZZZZZZZZZZZ?token=ZZZZZZ",
    "Failed query: select 1\nparams: ZZZZ, ZZZZ ZZZZ, ZZZZ",
  ];
  // Whole addresses that redact to an eighth of their length, then spaces, then "edge ", to
  // `length` characters: the text near the cut reaches the output.
  const ADDRESS = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@bbbbbbbbbbbbbbbbbbbbbbbb.example ";
  const shrinking = (length: number) => {
    const addresses = Math.floor((length - 5) / ADDRESS.length);
    return (
      ADDRESS.repeat(addresses) + " ".repeat(length - 5 - addresses * ADDRESS.length) + "edge "
    );
  };

  it.each(SECRETS)("does not let %s survive by straddling the cut", (secret) => {
    for (let inside = 0; inside <= secret.length; inside++) {
      const before = shrinking(REDACT_WINDOW - inside);
      const text = before + secret + " " + fill("x ", 100_000);
      expect(text.slice(0, REDACT_WINDOW)).toBe(before + secret.slice(0, inside));
      const out = redactText(text);
      // What is right before the cut is in the output, so the test reads the cut itself.
      expect(out).toContain("edge");
      expect(out).not.toContain("Z");
    }
  });

  it.each(SECRETS)("redacts %s early in a long input as it does in a short one", (secret) => {
    const out = redactText(secret + " " + fill("x ", 1_000_000));
    expect(out).not.toContain("Z");
    expect(out.startsWith(redactText(secret))).toBe(true);
  });

  // Review of #349, Low 4 (on main before #343 too): an escaped quote ended the value.
  it("redacts a JSON OAuth value past its escaped quotes", () => {
    expect(redactText('{"client_secret":"ab\\"cdZZZ ef","x":1}')).toBe(
      '{"client_secret":"[redacted]","x":1}',
    );
    expect(redactText('{"access_token":"ZZ\\\\","x":"kept"}')).toBe(
      '{"access_token":"[redacted]","x":"kept"}',
    );
  });

  it("redacts text no longer than the window as before, and says when it cut", () => {
    const text = `mail bob@x.example ${fill("word ", REDACT_WINDOW - 19)}`;
    expect(text).toHaveLength(REDACT_WINDOW);
    expect(redactText(text)).toBe(`mail [email] ${text.slice(19)}`.slice(0, 500));
    expect(redactText(text + "more")).toMatch(/^mail \[email\] word/);
    expect(redactText(fill("word ", 3 * REDACT_WINDOW) + "x")).not.toContain("[cut]"); // past 500
    expect(redactText("short " + fill("Z", 3 * REDACT_WINDOW))).toBe("short [cut]");
  });

  // The rules as regular expressions, as they were before #343: the rewrite must give the
  // same result on every text, short ones included.
  const before = (text: string) =>
    text
      .replace(/(\bFailed query:[\s\S]*?\bparams:)[\s\S]*$/, "$1 [redacted]")
      .replace(
        /(\bKey \([^)\n]*\)=)\([^\n]*\)( already exists| is not present in table| is still referenced)/g,
        "$1([redacted])$2",
      )
      .replace(/(\bFailing row contains )\([^\n]*\)/g, "$1([redacted])");

  it.each([
    "Key (a)Key (b)=(c) already exists.",
    "Key (a)=Key (b)=(c) is not present in table",
    "Key (Key (a)=(b) already exists",
    "Key (a)=(b) already exists, Key (c)=(d) is still referenced.",
    "Key (a)=() already exists",
    "Key (a)=) already exists",
    "xKey (a)=(b) already exists",
    "one\nKey (a)=(b) already exists\nKey (c)=(d\ne) already exists",
    "Failing row contains (a) and (b) c",
    "Failing row contains ( no close",
    "params: x Failed query: y paramsparams: z\nparams: w",
    "Failed query:params:",
  ])("stripQueryParams gives what its regular expressions gave for %j", (text) => {
    expect(stripQueryParams(text)).toBe(before(text));
  });

  it("stripQueryParams gives what its regular expressions gave, on 20,000 made-up texts", () => {
    const pieces = [
      "Key (",
      "xKey (",
      ")",
      "=(",
      "(",
      ") already exists",
      " is not present in table",
      ") is still referenced",
      "Failing row contains (",
      "Failed query:",
      "params:",
      "xparams:",
      "\n",
      "a",
      " ",
      "email",
      ".",
      "Key (email)=(a@b.c) already exists.",
    ];
    let seed = 343;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    for (let i = 0; i < 20_000; i++) {
      let text = "";
      const count = 1 + Math.floor(random() * 14);
      for (let j = 0; j < count; j++) text += pieces[Math.floor(random() * pieces.length)];
      expect(stripQueryParams(text), JSON.stringify(text)).toBe(before(text));
    }
  });
});
