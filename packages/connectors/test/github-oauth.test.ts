/**
 * D24: the user half of the GitHub App (web). PKCE, the authorization URL, the code
 * exchange, the user's installations and repositories, token revocation, and webhook
 * signatures. Recorded responses, no network.
 */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  authorizeUrl,
  exchangeCode,
  GithubUserClient,
  GithubUserFlowError,
  installUrl,
  pkceChallenge,
  randomToken,
  revokeUserToken,
  verifyWebhookSignature,
} from "../src/index";
import { json, mockFetch, on } from "./helpers";

const app = { clientId: "Iv23liTestClient", clientSecret: "client-secret" };

describe("authorization request", () => {
  it("computes the S256 challenge of RFC 7636, appendix B", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(randomToken());
  });

  it("asks GitHub for the user's authorization with PKCE S256 and the state", () => {
    const url = new URL(
      authorizeUrl({
        clientId: app.clientId,
        redirectUri: "https://stillshoko.com/api/github/callback",
        state: "s1",
        codeChallenge: "c1",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: app.clientId,
      redirect_uri: "https://stillshoko.com/api/github/callback",
      state: "s1",
      code_challenge: "c1",
      code_challenge_method: "S256",
      allow_signup: "false",
    });
    expect(installUrl("stillshoko")).toBe("https://github.com/apps/stillshoko/installations/new");
  });
});

describe("code exchange", () => {
  it("sends the code verifier and returns the user token", async () => {
    const gh = mockFetch(
      on("POST", "/login/oauth/access_token", () =>
        json({ access_token: "ghu_user", token_type: "bearer", scope: "" }),
      ),
    );
    const token = await exchangeCode(
      app,
      { code: "c", redirectUri: "https://x/cb", codeVerifier: "v" },
      { fetch: gh.fetch },
    );
    expect(token).toBe("ghu_user");
    expect(gh.calls[0]!.headers.accept).toBe("application/json");
    expect(gh.calls[0]!.body).toEqual({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code: "c",
      redirect_uri: "https://x/cb",
      code_verifier: "v",
    });
  });

  it("fails on GitHub's error answer (200 with `error`)", async () => {
    const gh = mockFetch(
      on("POST", "/login/oauth/access_token", () =>
        json({ error: "bad_verification_code", error_description: "expired" }),
      ),
    );
    await expect(
      exchangeCode(app, { code: "c", redirectUri: "r", codeVerifier: "v" }, { fetch: gh.fetch }),
    ).rejects.toMatchObject({ reason: "exchange_failed" });
  });

  it("revokes the user token with basic auth", async () => {
    const gh = mockFetch(
      on(
        "DELETE",
        `/applications/${app.clientId}/token`,
        () => new Response(null, { status: 204 }),
      ),
    );
    expect(await revokeUserToken(app, "ghu_user", { fetch: gh.fetch })).toBe(true);
    expect(gh.calls[0]!.headers.authorization).toBe(
      `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64")}`,
    );
    expect(gh.calls[0]!.body).toEqual({ access_token: "ghu_user" });
    const down = mockFetch(() => {
      throw new TypeError("network");
    });
    expect(
      await revokeUserToken(app, "ghu_user", { fetch: down.fetch, sleep: async () => undefined }),
    ).toBe(false);
  });
});

describe("what the user can see", () => {
  it("lists installations and repositories page by page, as the user", async () => {
    const repos = Array.from({ length: 130 }, (_, i) => ({
      id: 1000 + i,
      full_name: `acme/r${i}`,
      private: i % 2 === 0,
      default_branch: "main",
    }));
    const gh = mockFetch(
      on("GET", "/user/installations", () =>
        json({
          total_count: 2,
          installations: [
            {
              id: 1,
              account: { login: "acme", id: 5, type: "Organization" },
              repository_selection: "selected",
              suspended_at: null,
            },
            {
              id: 2,
              account: { login: "me", id: 6, type: "User" },
              repository_selection: "all",
              suspended_at: "2026-01-01T00:00:00Z",
            },
          ],
        }),
      ),
      on("GET", "/user/installations/1/repositories", (call) => {
        const page = Number(call.url.searchParams.get("page"));
        return json({ total_count: 130, repositories: repos.slice((page - 1) * 100, page * 100) });
      }),
    );
    const user = new GithubUserClient("ghu_user", { fetch: gh.fetch });
    const installations = await user.installations();
    expect(installations).toEqual([
      {
        id: 1,
        account: { login: "acme", id: 5, type: "Organization" },
        repositorySelection: "selected",
        suspended: false,
      },
      {
        id: 2,
        account: { login: "me", id: 6, type: "User" },
        repositorySelection: "all",
        suspended: true,
      },
    ]);
    const { repositories, truncated } = await user.repositories(1);
    expect(repositories).toHaveLength(130);
    expect(truncated).toBe(false);
    expect(repositories[0]).toEqual({
      id: 1000,
      fullName: "acme/r0",
      private: true,
      defaultBranch: "main",
      archived: false,
    });
    expect(gh.calls.every((c) => c.headers.authorization === "Bearer ghu_user")).toBe(true);
  });

  it("says so when the user cannot see an installation (404)", async () => {
    const gh = mockFetch(on("GET", /.*/, () => json({ message: "Not Found" }, 404)));
    const error = await new GithubUserClient("ghu_user", { fetch: gh.fetch })
      .repositories(999)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GithubUserFlowError);
    expect(error).toMatchObject({ reason: "not_your_installation" });
  });
});

describe("webhook signature", () => {
  const secret = "w".repeat(32);
  const body = JSON.stringify({ action: "deleted", installation: { id: 1 } });
  const sign = (b: string, s = secret) =>
    `sha256=${createHmac("sha256", s).update(b).digest("hex")}`;

  it("accepts GitHub's HMAC-SHA-256 of the exact body only", () => {
    expect(verifyWebhookSignature(secret, body, sign(body))).toBe(true);
    expect(verifyWebhookSignature(secret, Buffer.from(body), sign(body))).toBe(true);
    expect(verifyWebhookSignature(secret, `${body} `, sign(body))).toBe(false);
    expect(verifyWebhookSignature(secret, body, sign(body, "other-secret-other-secret-xx"))).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, body, sign(body).replace("sha256=", "sha1="))).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, body, "sha256=abcd")).toBe(false);
    expect(verifyWebhookSignature(secret, body, null)).toBe(false);
  });
});
