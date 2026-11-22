/**
 * Security review I7 against real errors: a failed Drizzle query (bound parameters) and
 * Better Auth's own log lines (email addresses) go through the redacting logger.
 */
import { describe, expect, it } from "vitest";
import { createAuth } from "@shoko/auth";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
import { reportRequestError, routeConsoleThroughLogger } from "../lib/server-logging";
import { setupDashboardTest, WEB } from "./helpers";

describe("production log redaction (I7)", () => {
  it("a failed query logs its SQL but not its parameters", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("test", "debug", {}, (l) => lines.push(l), { redact: true });
    const row = { id: "u-1", name: "x", email: "dup-secret@corp.example", emailVerified: false };
    await h.db.insert(schema.users).values(row);
    const error = await h.db
      .insert(schema.users)
      .values({ ...row, id: "u-2" })
      .then(() => null)
      .catch((e: unknown) => e);
    expect(String((error as Error).message)).toContain("dup-secret@corp.example");
    logger.error("query failed", { error });
    const out = lines.join("\n");
    expect(out).toContain("insert into");
    expect(out).toContain("users_email_unique");
    expect(out).not.toContain("dup-secret@corp.example");
    expect(out).not.toContain("u-2");
  });

  it("redacts every field, not only `error` (I-2)", () => {
    const lines: string[] = [];
    const logger = createLogger("test", "debug", {}, (l) => lines.push(l), { redact: true });
    logger.warn("odd", {
      detail: "mail alice@corp.example about https://stillshoko.com/reset-password?token=abc",
      nested: { list: ["bob@corp.example", 3, true, null] },
      count: 7,
    });
    const entry = JSON.parse(lines[0]!);
    expect(lines[0]).not.toMatch(/alice|bob|token=abc/);
    expect(entry).toMatchObject({
      detail: "mail [email] about https://stillshoko.com/[redacted]",
      nested: { list: ["[email]", 3, true, null] },
      count: 7,
    });
  });

  it("uncaught Next.js server errors and console output go through it (I-2)", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("web", "debug", {}, (l) => lines.push(l), { redact: true });
    const row = { id: "u-9", name: "x", email: "leak-secret@corp.example", emailVerified: false };
    await h.db.insert(schema.users).values(row);
    const error = await h.db
      .insert(schema.users)
      .values({ ...row, id: "u-10" })
      .catch((e: unknown) => e);
    reportRequestError(
      logger,
      error,
      { path: "/reset-password?token=secret-reset-token", method: "GET" },
      { routeType: "render" },
    );
    const fakeConsole = { ...console };
    routeConsoleThroughLogger(logger, fakeConsole);
    fakeConsole.error("Error rendering for leak-secret@corp.example", error);
    const out = lines.join("\n");
    expect(lines).toHaveLength(2);
    expect(out).not.toMatch(/leak-secret|secret-reset-token|u-10/);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      message: "uncaught server error",
      route: "/reset-password",
      method: "GET",
    });
  });

  it("Better Auth's messages go through the same logger", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: true });
    const auth = createAuth({ config: h.config, db: h.db, nextjs: false, logger });
    const person = await h.signUp("Known");
    await auth.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({ name: "x", email: person.email, password: "another-long-pass" }),
      }),
    );
    const out = lines.join("\n");
    expect(out).toContain("existing email");
    expect(out).not.toContain(person.email);
  });

  // Production check 2026-11-22: a sign-up with a foreign Origin made Better Auth log
  // "Invalid origin: https://evil.example" at ERROR. Anyone can send that request, so it
  // is a refused request, not a fault, and must not reach the error level.
  it("requests Better Auth refuses for their Origin or callback URL log as warnings", async () => {
    const h = await setupDashboardTest();
    const lines: string[] = [];
    const logger = createLogger("auth", "debug", {}, (l) => lines.push(l), { redact: true });
    const auth = createAuth({
      config: h.config,
      db: h.db,
      nextjs: false,
      logger,
      originCheck: true,
    });
    const post = (path: string, body: unknown, origin: string) =>
      auth.handler(
        new Request(`${WEB}/api/auth${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: JSON.stringify(body),
        }),
      );
    const origin = await post(
      "/sign-up/email",
      { name: "x", email: "origin-probe@corp.example", password: "a-long-enough-pass" },
      "https://evil.example",
    );
    const callback = await post(
      "/send-verification-email",
      { email: "callback-probe@corp.example", callbackURL: "https://evil.example/landing" },
      WEB,
    );
    expect(origin.status).toBe(403);
    expect(callback.status).toBe(403);
    const entries = lines.map((l) => JSON.parse(l) as { severity: string; message: string });
    const refusals = entries.filter((e) => /^Invalid (origin|callbackURL)/.test(e.message));
    expect(refusals.map((e) => e.severity)).toEqual(["WARN", "WARN"]);
    expect(entries.filter((e) => e.severity === "ERROR")).toEqual([]);
  });
});
