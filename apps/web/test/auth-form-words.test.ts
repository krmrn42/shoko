/**
 * What each auth form says when the server refuses it (sixth review of PR #94, R6-3): for
 * every refusal a person can cause from the form, the real endpoint is asked, and the words
 * the form shows for that answer are Shoko's own. Better Auth's wording ("Invalid request
 * body.", "Invalid email", "Password too short", "Invitation not found!") is for a developer
 * reading a response, and is listed here as what must not be shown.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  OWN_WORDS,
  TOO_MANY_ATTEMPTS,
  reasonFor,
  wordsFor,
  type ClientError,
} from "@shoko/auth/client";
import { SIGN_UP_FAILED, SIGN_UP_WORDS } from "../lib/auth-words";
import { setupDashboardTest, WEB } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
let h: Harness;
let cookie: string;
let email: string;

/** The error the auth client would hand the form for this request. */
async function refusal(path: string, body: unknown, withSession = false): Promise<ClientError> {
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        ...(withSession ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
  expect(res.ok, `${path} was expected to be refused`).toBe(false);
  return { ...((await res.json()) as object), status: res.status };
}

/** Better Auth's own sentences for the answers below: never what a person reads. */
const NOT_FOR_PEOPLE = [
  "Invalid request body.",
  "Invalid email",
  "Password too short",
  "Password too long",
  "Invalid token",
  "Invitation not found",
  "Invitation not found!",
  "Unauthorized",
  "User is not a member of the organization",
  "Provider not found",
  "Too many requests. Please try again later.",
];
const shown = (words: string) => {
  for (const raw of NOT_FOR_PEOPLE) expect(words).not.toBe(raw);
  expect(words).not.toMatch(/!$|request body|Unauthorized/);
  return words;
};
const password = "a-long-test-password";

beforeAll(async () => {
  h = await setupDashboardTest();
  const person = await h.signUp("Wordy");
  cookie = person.headers.get("cookie")!;
  email = person.email;
});

describe("Create account", () => {
  const form = (error: ClientError) => shown(wordsFor(error, SIGN_UP_FAILED, SIGN_UP_WORDS));
  it.each([
    ["an address without a domain ending", { name: "A", email: "a@b", password }],
    ["something that is not an address", { name: "A", email: "nope", password }],
    ["a name over 80 characters", { name: "n".repeat(100), email: "long@example.test", password }],
    ["a missing field", { email: "missing@example.test" }],
  ])("%s: says what to check, in the form's own words", async (_, body) => {
    const error = await refusal("/sign-up/email", body);
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(form(error)).toBe(SIGN_UP_WORDS.VALIDATION_ERROR);
  });

  it.each([
    [
      "a short password",
      "short",
      "PASSWORD_TOO_SHORT",
      "Use at least 10 characters for the password.",
    ],
    [
      "a password over 128 characters",
      "x".repeat(200),
      "PASSWORD_TOO_LONG",
      "Use 128 characters or fewer for the password.",
    ],
  ])("%s", async (_, tried, code, words) => {
    const error = await refusal("/sign-up/email", {
      name: "A",
      email: "pw@example.test",
      password: tried,
    });
    expect(error.code).toBe(code);
    expect(form(error)).toBe(words);
  });
});

describe("Sign in, Forgot password, Send it again", () => {
  it.each([
    ["Sign in", "/sign-in/email", { email: "nope", password }, "Could not sign in. Try again."],
    ["Sign in, a@b", "/sign-in/email", { email: "a@b", password }, "Could not sign in. Try again."],
    [
      "Forgot password",
      "/request-password-reset",
      { email: "nope" },
      "Could not send the link. Try again.",
    ],
    [
      "Send it again",
      "/send-verification-email",
      { email: "nope" },
      "Could not send the link. Try again later.",
    ],
  ])("%s with something that is not an address", async (_, path, body, fallback) => {
    const error = await refusal(path, body);
    expect(error.code).toBe("INVALID_EMAIL");
    expect(shown(wordsFor(error, fallback))).toBe("Enter a valid email address.");
  });

  it("Sign in with a wrong password (the form has its own branch for it; the table agrees)", async () => {
    const error = await refusal("/sign-in/email", { email, password: "not-the-password" });
    expect(error.code).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(shown(wordsFor(error, "Could not sign in. Try again."))).toBe(
      "Wrong email or password.",
    );
  });
});

describe("Choose a new password by link", () => {
  it("a short password", async () => {
    const error = await refusal("/reset-password", { newPassword: "short", token: "x" });
    expect(error.code).toBe("PASSWORD_TOO_SHORT");
    expect(shown(wordsFor(error, "Could not change the password. Try again."))).toBe(
      "Use at least 10 characters for the password.",
    );
  });

  it("a link that no longer works (the form shows its own page for it; the table agrees)", async () => {
    const error = await refusal("/reset-password", { newPassword: password, token: "x" });
    expect(error.code).toBe("INVALID_TOKEN");
    expect(shown(wordsFor(error, "x"))).toBe("This link no longer works. Ask for a new one.");
  });
});

describe("An invitation, the consent page, Continue with Google", () => {
  it.each([
    ["Accept", "/organization/accept-invitation"],
    ["Decline", "/organization/reject-invitation"],
  ])("%s for an invitation that is not there", async (_, path) => {
    const error = await refusal(path, { invitationId: "no-such" }, true);
    expect(error.code).toBe("INVITATION_NOT_FOUND");
    expect(shown(reasonFor(error))).toBe("This invitation is no longer open.");
  });

  it("Accept when signed out meanwhile", async () => {
    const error = await refusal("/organization/accept-invitation", { invitationId: "x" });
    expect(error.code).toBe("UNAUTHORIZED");
    expect(shown(reasonFor(error))).toBe("You are signed out. Sign in and try again.");
  });

  it("switching to an organization the person is not in", async () => {
    const error = await refusal("/organization/set-active", { organizationId: "no-such" }, true);
    expect(error.code).toBe("USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION");
    expect(shown(wordsFor(error, "x"))).toBe("You are not a member of that organization.");
  });

  it("Allow without the page's signed query: the form's own words, the server gave none", async () => {
    const error = await refusal("/oauth2/consent", { accept: false }, true);
    expect(error.code).toBeUndefined();
    expect(shown(wordsFor(error, "Could not complete the request. Try again."))).toBe(
      "Could not complete the request. Try again.",
    );
  });

  it("Continue with Google where Google is not set up", async () => {
    const error = await refusal("/sign-in/social", { provider: "google", callbackURL: "/app" });
    expect(error.code).toBe("PROVIDER_NOT_FOUND");
    expect(shown(wordsFor(error, "Could not reach Google. Try again."))).toBe(
      "Signing in with Google is not available.",
    );
  });

  it("a request the server wrote its own words for keeps them", async () => {
    const error = await refusal("/sign-in/social", { provider: "github", callbackURL: "/app" });
    expect(error.code).toBe("SIGN_IN_REQUEST_NOT_ALLOWED");
    expect(wordsFor(error, "x")).toBe("Sign in through the Continue with Google button.");
  });
});

describe("the table", () => {
  it("has words for every code met above and for Better Auth's rate limit", () => {
    expect(Object.keys(OWN_WORDS)).toEqual(
      expect.arrayContaining([
        "VALIDATION_ERROR",
        "INVALID_EMAIL",
        "INVALID_EMAIL_OR_PASSWORD",
        "PASSWORD_TOO_SHORT",
        "PASSWORD_TOO_LONG",
        "INVALID_TOKEN",
        "INVITATION_NOT_FOUND",
        "UNAUTHORIZED",
        "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION",
        "PROVIDER_NOT_FOUND",
      ]),
    );
    // Better Auth's limiter is off in tests; this is its answer, word for word.
    const limited = { status: 429, message: "Too many requests. Please try again later." };
    expect(shown(wordsFor(limited, "x"))).toBe(TOO_MANY_ATTEMPTS);
  });
});
