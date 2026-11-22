/** Security review L5: who the consent page says is asking, and that its query is signed. */
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { describeClient, verifiedConsentQuery } from "../lib/consent";
import { setupDashboardTest, WEB } from "./helpers";

describe("describeClient", () => {
  it("never leads with a dynamically registered client's own name", () => {
    const who = describeClient({
      clientId: "kq8RZ3opaque",
      clientName: "Claude Code",
      redirectUri: "http://127.0.0.1:8765/callback",
    });
    expect(who.headline).toBe("Allow an application at 127.0.0.1:8765 to search your libraries?");
    expect(who.headline).not.toContain("Claude");
    expect(who.publisher).toBeNull();
    expect(who.unverifiedName).toBe("Claude Code");
    expect(
      describeClient({ clientId: "x", clientName: "Claude", redirectUri: "cursor://anysphere/cb" })
        .headline,
    ).toBe("Allow an application at cursor://anysphere to search your libraries?");
    expect(describeClient({ clientId: "x", clientName: null, redirectUri: null }).headline).toBe(
      "Allow an application to search your libraries?",
    );
  });

  it("names a Client ID Metadata Document client with its verified host", () => {
    const who = describeClient({
      clientId: "https://claude.ai/oauth/claude-code-client-metadata",
      clientName: "Claude Code",
      redirectUri: "http://localhost:4567/callback",
    });
    expect(who.headline).toBe("Allow Claude Code from claude.ai to search your libraries?");
    expect(who.publisher).toBe("claude.ai");
    expect(who.unverifiedName).toBeNull();
    // A plain-http client id is not a verified publisher.
    expect(
      describeClient({
        clientId: "http://evil.example/meta",
        clientName: "Claude",
        redirectUri: "",
      }).publisher,
    ).toBeNull();
  });
});

describe("verifiedConsentQuery", () => {
  it("accepts only the query Better Auth signed, and only its signed parameters", async () => {
    const h = await setupDashboardTest();
    const person = await h.signUp("Consent");
    const reg = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude Code",
          redirect_uris: ["http://127.0.0.1:8765/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    const { client_id } = (await reg.json()) as { client_id: string };
    const authorize = new URL(`${WEB}/api/auth/oauth2/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: "http://127.0.0.1:8765/callback",
      scope: "openid libraries:read",
      state: "s",
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
      resource: `${h.config.mcp.resource}`,
    }).toString();
    const res = await h.auth.handler(
      new Request(authorize, {
        headers: {
          cookie: person.headers.get("cookie")!,
          Accept: "text/html",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        },
        redirect: "manual",
      }),
    );
    const location = res.headers.get("location") ?? ((await res.json()) as { url: string }).url;
    const consent = new URL(location, WEB);
    expect(consent.pathname).toBe("/consent");
    const params = (search: URLSearchParams) => {
      const out: Record<string, string | string[]> = {};
      for (const key of new Set(search.keys())) {
        const all = search.getAll(key);
        out[key] = all.length === 1 ? all[0]! : all;
      }
      return out;
    };
    const secret = h.config.auth.secret;

    const ok = await verifiedConsentQuery(params(consent.searchParams), secret);
    expect(ok?.get("client_id")).toBe(client_id);

    const tampered = new URLSearchParams(consent.searchParams);
    tampered.set("redirect_uri", "https://evil.example/cb");
    expect(await verifiedConsentQuery(params(tampered), secret)).toBeNull();

    const appended = new URLSearchParams(consent.searchParams);
    appended.append("client_name", "Totally Legit");
    const withExtra = await verifiedConsentQuery(params(appended), secret);
    expect(withExtra?.has("client_name")).toBe(false);

    const unsigned = new URLSearchParams(consent.searchParams);
    unsigned.delete("sig");
    expect(await verifiedConsentQuery(params(unsigned), secret)).toBeNull();
    expect(await verifiedConsentQuery(params(consent.searchParams), "x".repeat(40))).toBeNull();
    expect(await verifiedConsentQuery({ client_id }, secret)).toBeNull();
  });
});
