/**
 * Sign-up source: the optional `ref` / `utm_source` of the landing URL, sent by the sign-up
 * form as `signupSource`, is stored once on the user: [a-z0-9_-], 64 characters at most,
 * first touch wins.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { pickSignupSource, parseSignupSource } from "@shoko/auth/signup-source";
import { schema } from "@shoko/db";
import { setupDashboardTest, WEB } from "./helpers";

let h: Awaited<ReturnType<typeof setupDashboardTest>>;
beforeAll(async () => {
  h = await setupDashboardTest();
});

async function signUpWith(source: unknown, name = "Src") {
  const email = `${name.toLowerCase()}-${Math.random().toString(16).slice(2, 8)}@example.test`;
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB },
      body: JSON.stringify({
        name,
        email,
        password: "a-long-test-password",
        ...(source === undefined ? {} : { signupSource: source }),
      }),
    }),
  );
  expect(res.status).toBe(200);
  const [row] = await h.db.select().from(schema.users).where(eq(schema.users.email, email));
  return row!;
}

describe("parsing", () => {
  it("accepts [a-z0-9_-] up to 64 characters, lower-cased", () => {
    expect(parseSignupSource("HN-launch_2")).toBe("hn-launch_2");
    expect(parseSignupSource("a".repeat(64))).toBe("a".repeat(64));
  });
  it("rejects everything else instead of trimming it", () => {
    for (const bad of [
      "",
      "a".repeat(65),
      "a b",
      "a/b",
      "<script>",
      "é",
      "a.b",
      5,
      null,
      undefined,
    ])
      expect(parseSignupSource(bad)).toBeNull();
  });
  it("prefers ref over utm_source, and falls back when ref is invalid", () => {
    expect(pickSignupSource("hn", "x")).toBe("hn");
    expect(pickSignupSource(undefined, "newsletter")).toBe("newsletter");
    expect(pickSignupSource("bad value", "newsletter")).toBe("newsletter");
    expect(pickSignupSource(undefined, undefined)).toBeNull();
  });
});

describe("sign-up", () => {
  it("stores a valid source on the new user", async () => {
    expect((await signUpWith("show-hn")).signupSource).toBe("show-hn");
  });
  it("stores nothing when there is none", async () => {
    expect((await signUpWith(undefined)).signupSource).toBeNull();
  });
  it("drops an invalid or over-long value server-side, and still signs up", async () => {
    expect((await signUpWith("<img src=x>")).signupSource).toBeNull();
    expect((await signUpWith("a".repeat(65))).signupSource).toBeNull();
    expect((await signUpWith(12345)).signupSource).toBeNull();
  });
  it("the database refuses a value of the wrong shape", async () => {
    const user = await signUpWith("ok");
    await expect(
      h.db
        .update(schema.users)
        .set({ signupSource: "Bad Value" })
        .where(eq(schema.users.id, user.id)),
    ).rejects.toThrow();
  });
  it("a sign-up that re-claims a never-verified account replaces its source", async () => {
    const reSignUp = (email: string, source?: string) =>
      h.auth.handler(
        new Request(`${WEB}/api/auth/sign-up/email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: WEB },
          body: JSON.stringify({
            name: "Owner",
            email,
            password: "owners-own-password",
            ...(source === undefined ? {} : { signupSource: source }),
          }),
        }),
      );
    const sourceOf = async (email: string) =>
      (await h.db.select().from(schema.users).where(eq(schema.users.email, email)))[0]!;

    const first = await signUpWith("squatter-ref", "Squat");
    expect((await reSignUp(first.email, "Show-HN")).status).toBe(200);
    const replaced = await sourceOf(first.email);
    expect(replaced.id).toBe(first.id); // re-claimed in place (R1), not re-created
    expect(replaced.signupSource).toBe("show-hn");

    // A re-claiming sign-up with no source, or an invalid one, leaves none.
    const second = await signUpWith("squatter-ref", "Squat2");
    expect((await reSignUp(second.email)).status).toBe(200);
    expect((await sourceOf(second.email)).signupSource).toBeNull();
    const third = await signUpWith("squatter-ref", "Squat3");
    expect((await reSignUp(third.email, "<b>")).status).toBe(200);
    expect((await sourceOf(third.email)).signupSource).toBeNull();
  });
  it("a sign-up for a verified address never changes its source", async () => {
    const person = await h.signUp("Verified");
    await h.db
      .update(schema.users)
      .set({ signupSource: "original" })
      .where(eq(schema.users.id, person.userId));
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({
          name: "Someone",
          email: person.email,
          password: "someone-elses-password",
          signupSource: "late",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const [row] = await h.db.select().from(schema.users).where(eq(schema.users.id, person.userId));
    expect(row!.signupSource).toBe("original");
  });
  it("first touch wins: update-user cannot change it", async () => {
    const person = await h.signUp("Keeper");
    await h.auth.api.updateUser({
      headers: person.headers,
      body: { name: "Keeper 2", signupSource: "late" } as never,
    });
    const [row] = await h.db.select().from(schema.users).where(eq(schema.users.id, person.userId));
    expect(row!.name).toBe("Keeper 2");
    expect(row!.signupSource).toBeNull();
  });
});
