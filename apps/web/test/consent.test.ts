/**
 * Security review L5 and second review N11: who the consent page says is asking, where
 * the code goes, and that its query is signed.
 */
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEFAULT_KNOWN_PUBLISHERS } from "@shoko/config";
import { describeClient, verifiedConsentQuery } from "../lib/consent";
import { setupDashboardTest, WEB } from "./helpers";

const knownPublishers = [...DEFAULT_KNOWN_PUBLISHERS];

describe("describeClient", () => {
  it("never leads with a dynamically registered client's own name", () => {
    const who = describeClient({
      clientId: "kq8RZ3opaque",
      clientName: "Claude Code",
      redirectUri: "http://127.0.0.1:8765/callback",
      knownPublishers,
    });
    expect(who.headline).toBe("Allow an application at 127.0.0.1:8765 to search your libraries?");
    expect(who.headline).not.toContain("Claude");
    expect(who.publisher).toBeNull();
    expect(who.unverifiedName).toBe("Claude Code");
    expect(who.returnKind).toBe("this-computer");
    expect(who.returnAddress).toBe("http://127.0.0.1:8765/callback");
    // Two addresses on one host are told apart: each is its own Allow (issue #145).
    expect(
      describeClient({
        clientId: "x",
        clientName: null,
        redirectUri: "https://sites.example/mallory/cb",
        knownPublishers,
      }).returnAddress,
    ).toBe("https://sites.example/mallory/cb");
    const app = describeClient({
      clientId: "x",
      clientName: "Claude",
      redirectUri: "cursor://anysphere/cb",
      knownPublishers,
    });
    expect(app.headline).toBe(
      "Allow an application at cursor://anysphere to search your libraries?",
    );
    expect(app.returnKind).toBe("app");
    expect(app.returnAddress).toBe("cursor://anysphere/cb");
    const none = describeClient({
      clientId: "x",
      clientName: null,
      redirectUri: null,
      knownPublishers,
    });
    expect(none.headline).toBe("Allow an application to search your libraries?");
    expect(none.returnAddress).toBeNull();
    expect(
      describeClient({ clientId: "x", clientName: null, redirectUri: "not a url", knownPublishers })
        .returnAddress,
    ).toBeNull();
  });

  it("names a known publisher's Client ID Metadata Document client with its verified host", () => {
    expect(knownPublishers).toEqual([
      "claude.ai",
      "chatgpt.com",
      "openai.com",
      "vscode.dev",
      "cursor.com",
    ]);
    const who = describeClient({
      clientId: "https://claude.ai/oauth/claude-code-client-metadata",
      clientName: "Claude Code",
      redirectUri: "http://localhost:4567/callback",
      knownPublishers,
    });
    expect(who.headline).toBe("Allow Claude Code from claude.ai to search your libraries?");
    expect(who.publisher).toBe("claude.ai");
    expect(who.knownPublisher).toBe(true);
    expect(who.unverifiedName).toBeNull();
    // The code goes to this computer, not to claude.ai: shown prominently.
    expect(who.returnsTo).toBe("localhost:4567");
    // Issue #145: the page names the whole address, which is what Allow covers.
    expect(who.returnAddress).toBe("http://localhost:4567/callback");
    expect(who.returnKind).toBe("this-computer");
    expect(who.returnsElsewhere).toBe(true);

    for (const [clientId, name, redirectUri, headline] of [
      [
        "https://claude.ai/oauth/mcp-oauth-client-metadata",
        "Claude",
        "https://claude.ai/api/mcp/auth_callback",
        "Allow Claude from claude.ai to search your libraries?",
      ],
      [
        "https://chatgpt.com/oauth/client.json",
        "ChatGPT",
        "https://chatgpt.com/connector_platform_oauth_redirect",
        "Allow ChatGPT from chatgpt.com to search your libraries?",
      ],
      [
        "https://vscode.dev/oauth/client-metadata.json",
        "Visual Studio Code",
        "https://vscode.dev/redirect",
        "Allow Visual Studio Code from vscode.dev to search your libraries?",
      ],
    ] as const) {
      const real = describeClient({ clientId, clientName: name, redirectUri, knownPublishers });
      expect(real.headline).toBe(headline);
      expect(real.returnsElsewhere, clientId).toBe(false);
    }
    const vscodeLocal = describeClient({
      clientId: "https://vscode.dev/oauth/client-metadata.json",
      clientName: "Visual Studio Code",
      redirectUri: "http://127.0.0.1:33418/",
      knownPublishers,
    });
    expect(vscodeLocal.returnsElsewhere).toBe(true);
    expect(vscodeLocal.returnsTo).toBe("127.0.0.1:33418");

    // A plain-http client id is not a verified publisher.
    expect(
      describeClient({
        clientId: "http://evil.example/meta",
        clientName: "Claude",
        redirectUri: "",
        knownPublishers,
      }).publisher,
    ).toBeNull();
  });

  it("does not lead with the name a document on any other host gives itself (N11)", () => {
    const who = describeClient({
      clientId: "https://docs.example.org/oauth/client.json",
      clientName: "Claude",
      redirectUri: "https://docs.example.org/cb",
      knownPublishers,
    });
    expect(who.headline).toBe(
      "Allow an application from docs.example.org to search your libraries?",
    );
    expect(who.headline).not.toContain("Claude");
    expect(who.publisher).toBe("docs.example.org");
    expect(who.knownPublisher).toBe(false);
    expect(who.unverifiedName).toBe("Claude");
    expect(who.returnsElsewhere).toBe(false);

    // Look-alikes of a known host are not that host.
    for (const clientId of [
      "https://claude.ai.docs.example.org/meta",
      "https://www.claude.ai/meta",
      "https://claude.ai:8443/meta",
      "https://chatgpt.com.example/meta",
    ]) {
      const lookalike = describeClient({
        clientId,
        clientName: "Claude",
        redirectUri: "http://127.0.0.1:9/cb",
        knownPublishers,
      });
      expect(lookalike.headline, clientId).not.toContain("Claude");
      expect(lookalike.unverifiedName, clientId).toBe("Claude");
      expect(lookalike.returnsElsewhere, clientId).toBe(true);
    }

    // The list is configuration: a host can be added, and without it the name does not lead.
    const custom = describeClient({
      clientId: "https://docs.example.org/oauth/client.json",
      clientName: "Docs Agent",
      redirectUri: "org.example.docs:/oauth",
      knownPublishers: ["docs.example.org"],
    });
    expect(custom.headline).toBe(
      "Allow Docs Agent from docs.example.org to search your libraries?",
    );
    expect(custom.returnKind).toBe("app");
    expect(custom.returnsTo).toBe("org.example.docs:");
    expect(custom.returnsElsewhere).toBe(true);
    expect(
      describeClient({
        clientId: "https://claude.ai/oauth/claude-code-client-metadata",
        clientName: "Claude Code",
        redirectUri: "http://localhost:1/callback",
        knownPublishers: [],
      }).headline,
    ).toBe("Allow an application from claude.ai to search your libraries?");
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
