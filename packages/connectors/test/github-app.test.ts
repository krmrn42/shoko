/**
 * D24: Shoko as its GitHub App. Recorded GitHub responses (no network): the app JWT, the
 * installation token scoped to one repository and read-only, the sync-time checks
 * (uninstalled, suspended, repository removed, another app), and Shoko's own installation
 * for public repositories (never a way into a private one).
 */
import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ConnectorError, createAppJwt, GithubAppClient, libraryAccess } from "../src/index";
import { json, mockFetch, on, type Call } from "./helpers";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const CLIENT_ID = "Iv23liTestClient";
const APP_ID = 5879629;
const NOW = Date.parse("2026-11-22T12:00:00Z");

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

function client(fetch: ReturnType<typeof mockFetch>["fetch"], appId: number | null = APP_ID) {
  return new GithubAppClient({
    credentials: { clientId: CLIENT_ID, appId, privateKey: PEM },
    fetch,
    now: () => NOW,
    sleep: async () => undefined,
  });
}

const installation = (over: Record<string, unknown> = {}) => ({
  id: 77,
  app_id: APP_ID,
  account: { login: "acme", id: 9, type: "Organization" },
  repository_selection: "selected",
  suspended_at: null,
  permissions: { contents: "read", metadata: "read" },
  ...over,
});

const token = (over: Record<string, unknown> = {}) => ({
  token: "ghs_minted_for_one_repo",
  expires_at: new Date(NOW + 3600_000).toISOString(),
  permissions: { contents: "read", metadata: "read" },
  repository_selection: "selected",
  repositories: [{ id: 501, full_name: "acme/handbook", private: true, visibility: "private" }],
  ...over,
});

const bearer = (call: Call) => call.headers.authorization?.replace(/^Bearer /, "") ?? "";

describe("app JWT", () => {
  it("is RS256, issued by the client ID, backdated 60 s and valid 9 minutes", () => {
    const jwt = createAppJwt({ clientId: CLIENT_ID, privateKey: PEM }, NOW);
    const [header, payload, signature] = jwt.split(".");
    expect(decode(header!)).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = decode(payload!);
    expect(claims).toEqual({
      iss: CLIENT_ID,
      iat: Math.floor(NOW / 1000) - 60,
      exp: Math.floor(NOW / 1000) + 540,
    });
    // GitHub refuses a JWT that expires more than 10 minutes after it was issued.
    expect(claims.exp - Math.floor(NOW / 1000)).toBeLessThanOrEqual(600);
    const ok = createVerify("RSA-SHA256")
      .update(`${header}.${payload}`)
      .verify(publicKey, Buffer.from(signature!, "base64url"));
    expect(ok).toBe(true);
  });

  it("is sent to the app endpoints, never a stored token", async () => {
    const gh = mockFetch(
      on("GET", "/app/installations/77", () => json(installation())),
      on("POST", "/app/installations/77/access_tokens", () => json(token())),
    );
    await libraryAccess(client(gh.fetch), {
      installationId: 77,
      repositoryId: 501,
      repo: "acme/handbook",
    });
    for (const call of gh.calls) {
      expect(decode(bearer(call).split(".")[1]!).iss).toBe(CLIENT_ID);
    }
  });
});

describe("library access (sync-time check)", () => {
  const target = { installationId: 77, repositoryId: 501, repo: "acme/handbook" };

  it("mints a token for the one repository, contents and metadata read only", async () => {
    const gh = mockFetch(
      on("GET", "/app/installations/77", () => json(installation())),
      on("POST", "/app/installations/77/access_tokens", () =>
        json(token({ repositories: [{ id: 501, full_name: "acme/renamed", private: true }] })),
      ),
    );
    const access = await libraryAccess(client(gh.fetch), target);
    expect(access.token).toBe("ghs_minted_for_one_repo");
    // A renamed repository is read under its current name.
    expect(access.repo).toBe("acme/renamed");
    const mint = gh.calls.find((c) => c.method === "POST")!;
    expect(mint.body).toEqual({
      repository_ids: [501],
      permissions: { contents: "read", metadata: "read" },
    });
  });

  it("refuses an uninstalled installation without minting anything", async () => {
    const gh = mockFetch(
      on("GET", "/app/installations/77", () => json({ message: "Not Found" }, 404)),
    );
    const error = await libraryAccess(client(gh.fetch), target).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect(error).toMatchObject({ kind: "forbidden", detail: "installation_not_found" });
    expect((error as Error).message).toMatch(/no longer installed.*read nothing/);
    expect(gh.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("refuses a suspended installation", async () => {
    const gh = mockFetch(
      on("GET", "/app/installations/77", () =>
        json(installation({ suspended_at: "2026-11-21T00:00:00Z" })),
      ),
    );
    await expect(libraryAccess(client(gh.fetch), target)).rejects.toMatchObject({
      kind: "forbidden",
      detail: "installation_suspended",
      message: expect.stringMatching(/acme is suspended/),
    });
    expect(gh.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("refuses a repository removed from the installation (GitHub answers 422)", async () => {
    const gh = mockFetch(
      on("GET", "/app/installations/77", () => json(installation())),
      on("POST", "/app/installations/77/access_tokens", () =>
        json(
          {
            message:
              "There is at least one repository that does not exist or is not accessible to the parent installation.",
          },
          422,
        ),
      ),
    );
    await expect(libraryAccess(client(gh.fetch), target)).rejects.toMatchObject({
      kind: "forbidden",
      detail: "repository_not_in_installation",
      message: expect.stringMatching(/no longer includes acme\/handbook/),
    });
  });

  it("refuses a token GitHub did not narrow as asked", async () => {
    for (const wide of [
      token({ permissions: { contents: "write", metadata: "read" } }),
      token({ permissions: { contents: "read", metadata: "read", issues: "read" } }),
      token({
        repositories: [
          { id: 501, full_name: "acme/handbook", private: true },
          { id: 502, full_name: "acme/other", private: true },
        ],
      }),
      token({ repositories: [{ id: 999, full_name: "acme/else", private: true }] }),
      token({ repositories: undefined }),
    ]) {
      const gh = mockFetch(
        on("GET", "/app/installations/77", () => json(installation())),
        on("POST", "/app/installations/77/access_tokens", () => json(wide)),
      );
      await expect(libraryAccess(client(gh.fetch), target)).rejects.toMatchObject({
        detail: "repository_not_in_installation",
      });
    }
  });

  it("refuses an installation of another app", async () => {
    const gh = mockFetch(
      on("GET", "/app/installations/77", () => json(installation({ app_id: 1 }))),
    );
    await expect(libraryAccess(client(gh.fetch), target)).rejects.toMatchObject({
      kind: "config",
    });
  });

  it("treats refused app credentials as a temporary failure", async () => {
    const gh = mockFetch(
      on("GET", "/app/installations/77", () => json({ message: "Bad credentials" }, 401)),
    );
    const error = (await libraryAccess(client(gh.fetch), target).catch(
      (e: unknown) => e,
    )) as ConnectorError;
    expect(error.kind).toBe("unavailable");
    expect(error.retryable).toBe(true);
  });
});
