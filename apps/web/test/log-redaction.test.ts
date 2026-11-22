/**
 * Security review I7 against real errors: a failed Drizzle query (bound parameters) and
 * Better Auth's own log lines (email addresses) go through the redacting logger.
 */
import { describe, expect, it } from "vitest";
import { createAuth } from "@shoko/auth";
import { createLogger } from "@shoko/config/logger";
import { schema } from "@shoko/db";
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
});
