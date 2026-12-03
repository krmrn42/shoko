/** Security review I7: what errors may say in a production log. */
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logger";
import { redactText, sanitizeError, sanitizeField } from "../src/log-sanitizer";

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

// Issue #338: GitHub's stateless tokens, `gh?_<app id>_<JWT>`, about 520 characters, which
// GitHub has been rolling out to installation tokens since 2026-04-27 and says user-to-server
// tokens will follow. Every token here is made up.
describe("GitHub's stateless tokens (issue #338)", () => {
  const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");
  const header = b64url('{"alg":"RS256","typ":"JWT"}');
  const payload = b64url(
    JSON.stringify({ iss: "made-up", exp: 1_796_000_000, pad: "x".repeat(120) }),
  );
  // A 2048-bit RS256 signature is 256 bytes: 342 base64url characters, with `-` and `_`.
  const signature = b64url(Buffer.from(Array.from({ length: 256 }, (_, i) => (i * 37) % 256)));
  const SEGMENTS = [header, payload, signature];
  const APP_IDS = ["1", "1234567", "12345678901234567890"];
  const PREFIXES = ["ghs", "ghu", "gho", "ghr", "ghp"];
  const stateless = (prefix: string, appId: string) =>
    `${prefix}_${appId}_${header}.${payload}.${signature}`;

  function expectGone(out: string, prefix: string, appId: string) {
    for (const segment of SEGMENTS) expect(out).not.toContain(segment);
    expect(out).not.toContain(`${prefix}_${appId}`);
  }

  it("builds tokens of the real length", () => {
    expect(stateless("ghs", "1").length).toBeGreaterThanOrEqual(520);
    expect(signature).toMatch(/[-_]/);
  });

  for (const prefix of PREFIXES) {
    for (const appId of APP_IDS) {
      describe(`${prefix}_ with an app id of ${appId.length} digits`, () => {
        const token = stateless(prefix, appId);

        it("is redacted as a bare word in a message", () => {
          const out = redactText(`git clone failed with ${token} after 3 tries`);
          expectGone(out, prefix, appId);
          expect(out).toBe("git clone failed with [token] after 3 tries");
        });

        it("is redacted in an Error's message and its stack frames", () => {
          const error = new Error(`git fetch with ${token} exited 128`);
          error.stack = `Error: ${error.message}\n    at clone (/srv/worker/${token}.js:1:1)\n    at ${token} (node:internal:2:2)`;
          const out = JSON.stringify(sanitizeError(error));
          expectGone(out, prefix, appId);
          expect(out).toContain("exited 128");
          expect(out).toContain("    at clone");
        });

        it("is redacted in a string field with an ordinary name", () => {
          const out = String(sanitizeField("detail", `installation check: ${token}`));
          expectGone(out, prefix, appId);
          expect(out).toBe("installation check: [token]");
        });

        it("is redacted after `Authorization: token ` and `Authorization: Bearer `", () => {
          const out = redactText(
            `GET /repos/o/r 401 with Authorization: token ${token}; retried with Authorization: Bearer ${token}`,
          );
          expectGone(out, prefix, appId);
          expect(out).toContain("GET /repos/o/r 401");
        });

        it('is redacted as the value of "token" in a JSON text', () => {
          const body = JSON.stringify({
            token,
            expires_at: "2026-12-03T13:00:00Z",
            permissions: { contents: "read", metadata: "read" },
            repository_selection: "selected",
          });
          const out = redactText(`POST /app/installations/42/access_tokens 201 ${body}`);
          expectGone(out, prefix, appId);
          expect(out).toContain("access_tokens 201");
          expect(out).toContain('"expires_at":"2026-12-03T13:00:00Z"');
        });

        it("is redacted by the production logger, wherever it is put", () => {
          const { logger, text } = capture(true);
          logger.error(`sync failed: ${token}`, {
            detail: `clone of ${token}`,
            nested: { reason: [`bad credential ${token}`] },
            error: new Error(`git with ${token}`, { cause: new Error(`cause ${token}`) }),
          });
          expectGone(text(), prefix, appId);
          expect(text()).toContain("sync failed: [token]");
        });
      });
    }
  }

  it("redacts a JWT that follows a word character", () => {
    const jwt = `${header}.${payload}.${signature}`;
    for (const text of [`key_${jwt}`, `v1${jwt}`, `x-${jwt}`]) {
      const out = redactText(`sent ${text} upstream`);
      for (const segment of SEGMENTS) expect(out).not.toContain(segment);
      expect(out).toContain("upstream");
    }
  });

  // Review of PR #344, L1: a JSON-stringified value turns a newline into `\n`, a URL turns
  // a space into `%20`; both end in a word character, so a shape behind `\b` was kept.
  it("redacts every token shape whatever character comes before it", () => {
    const shapes = [
      "ghs_" + "Zq9".repeat(12),
      "ghu_" + "Pk7".repeat(12),
      "github_pat_" + "A1".repeat(20),
      "shk_" + "G".repeat(40),
      "ntn_" + "F".repeat(40),
      "secret_" + "S".repeat(40),
      "lin_api_" + "0".repeat(40),
      "fko_" + "a".repeat(43),
      stateless("ghs", "1234567"),
    ];
    for (const token of shapes) {
      for (const before of ["\\n", "\\t", "\\r", "%20", "%3D", "\\u0020", "prefix", "7"]) {
        const out = redactText(`stderr: fatal: auth${before}${token} end`);
        expect(out).toBe(`stderr: fatal: auth${before}[token] end`);
      }
    }
  });

  it("redacts a token in a JSON-stringified value through the production logger", () => {
    const { logger, text } = capture(true);
    const ghs = "ghs_" + "Zq9".repeat(12);
    const ghu = "ghu_" + "Pk7".repeat(12);
    // What web's console routing writes for an argument that is not an Error.
    logger.error(
      `git failed ${JSON.stringify({ stderr: `fatal: auth\n${ghs}`, hint: `try\t${ghu}` })}`,
    );
    logger.error("git failed", { args: JSON.stringify({ stderr: `fatal: auth\n${ghs}` }) });
    expect(text()).not.toContain(ghs);
    expect(text()).not.toContain(ghu);
    expect(text()).toContain("fatal: auth");
  });

  it("redacts any credential after GitHub's `token` scheme, whatever its shape", () => {
    expect(redactText("sent Authorization: token opaque-value-1234 to /user")).toBe(
      "sent Authorization: token [redacted] to /user",
    );
    expect(redactText(`{"authorization":"token opaque-value-1234"}`)).toBe(
      `{"authorization":"token [redacted]"}`,
    );
  });

  it("keeps the sentence around a token, and text that only looks like a prefix", () => {
    const classic = "ghs_" + "D".repeat(36);
    expect(redactText(`token ${classic}. Next step`)).toBe("token [token]. Next step");
    expect(redactText(`${stateless("ghs", "7")}.`)).toBe("[token].");
    const plain = "prefixes ghs_ and ghu_ are GitHub's; the authorization token expired";
    expect(redactText(plain)).toBe(plain);
  });
});
