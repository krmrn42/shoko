/**
 * The organization a connection is bound to is the one the consent page showed (fourth
 * review of PR #94, R4-1). Allow names the organization on the page; the server binds the
 * session's active organization and refuses when that is another one: the person switched
 * in another tab, or a switch reached the server and its answer was lost. Through Better
 * Auth's real endpoints, against Postgres.
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { CONSENT_ORGANIZATION_CHANGED, CONSENT_ORGANIZATION_HEADER } from "@shoko/auth/constants";
import { schema } from "@shoko/db";
import { setupDashboardTest, WEB } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
type Person = Awaited<ReturnType<Harness["signUp"]>>;

let h: Harness;
let person: Person;
/** The organization made at sign-up, and a second one the person owns. */
let first: string;
let second: string;

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  h.auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: person.headers.get("cookie")!,
        origin: WEB,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

async function activeNow(): Promise<string> {
  const session = await h.auth.api.getSession({
    headers: person.headers,
    query: { disableCookieCache: true },
  });
  return session!.session.activeOrganizationId as string;
}

async function switchTo(organizationId: string) {
  const res = await post("/organization/set-active", { organizationId });
  expect(res.status).toBe(200);
  expect(await activeNow()).toBe(organizationId);
}

/** A new application asks to connect; the query of the consent page it is sent to. */
async function consentQuery(): Promise<{ clientId: string; query: string }> {
  const reg = await h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "An agent",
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
  return { clientId: client_id, query: consent.search.slice(1) };
}

/** Press Allow on a page showing `shown`. */
const allow = (query: string, shown: string) =>
  post(
    "/oauth2/consent",
    { accept: true, oauth_query: query },
    { [CONSENT_ORGANIZATION_HEADER]: shown },
  );

/** The organizations the application was granted, from the stored consent. */
async function granted(clientId: string): Promise<(string | null)[]> {
  const rows = await h.db
    .select({ referenceId: schema.oauthConsents.referenceId })
    .from(schema.oauthConsents)
    .where(eq(schema.oauthConsents.clientId, clientId));
  return rows.map((row) => row.referenceId);
}

async function expectCode(res: Response) {
  const url = res.headers.get("location") ?? ((await res.json()) as { url: string }).url;
  const target = new URL(url);
  expect(`${target.origin}${target.pathname}`).toBe("http://127.0.0.1:8765/callback");
  expect(target.searchParams.get("code")).toBeTruthy();
}

async function expectRefused(res: Response) {
  expect(res.status).toBe(409);
  const body = (await res.json()) as { code?: string; message?: string; url?: string };
  expect(body.code).toBe(CONSENT_ORGANIZATION_CHANGED);
  expect(body.message).toBe("The organization changed. Check the one shown, then allow again.");
  // No address to send the browser to, so no code.
  expect(body.url).toBeUndefined();
  expect(res.headers.get("location")).toBeNull();
}

beforeAll(async () => {
  h = await setupDashboardTest();
  person = await h.signUp("Consentorg");
  first = person.organizationId;
  const made = await post("/organization/create", { name: "Second Co", slug: "second-co-r41" });
  expect(made.status).toBe(200);
  second = ((await made.json()) as { id: string }).id;
  expect(second).not.toBe(first);
});

describe("Allow binds the organization the page showed, or nothing", () => {
  it("grants the organization shown when the session still holds it", async () => {
    await switchTo(first);
    const { clientId, query } = await consentQuery();
    await expectCode(await allow(query, first));
    expect(await granted(clientId)).toEqual([first]);
  });

  it("refuses when the session holds another organization than the page showed", async () => {
    // The page showed the first; a switch reached the server and the page never learned.
    await switchTo(first);
    const { clientId, query } = await consentQuery();
    await switchTo(second);
    await expectRefused(await allow(query, first));
    expect(await granted(clientId)).toEqual([]);
    // Shown again from the server, the page names the second: that is what Allow grants.
    await expectCode(await allow(query, await activeNow()));
    expect(await granted(clientId)).toEqual([second]);
  });

  it("refuses the other way round too: the page showed the switch, the server never made it", async () => {
    await switchTo(first);
    const { clientId, query } = await consentQuery();
    await expectRefused(await allow(query, second));
    expect(await granted(clientId)).toEqual([]);
    expect(await activeNow()).toBe(first);
  });

  it("refuses an organization that is not the person's at all, the same way", async () => {
    await switchTo(first);
    const { clientId, query } = await consentQuery();
    await expectRefused(await allow(query, "org_of_someone_else"));
    expect(await granted(clientId)).toEqual([]);
  });

  it.each([
    ["none", {}],
    ["an empty one", { [CONSENT_ORGANIZATION_HEADER]: "" }],
    ["only spaces", { [CONSENT_ORGANIZATION_HEADER]: "   " }],
  ])(
    "an Allow that names %s grants nothing and is sent back to the consent page",
    async (_, headers) => {
      await switchTo(second);
      const { clientId, query } = await consentQuery();
      const res = await post("/oauth2/consent", { accept: true, oauth_query: query }, headers);
      // What a consent page from before this rule does with it: it goes to `url`, which is
      // the consent page again, now the current one.
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ url: `${WEB}/consent?${query}`, redirect: true });
      expect(await granted(clientId)).toEqual([]);
      // That page names what the server holds, and that is granted.
      await expectCode(await allow(query, await activeNow()));
      expect(await granted(clientId)).toEqual([second]);
    },
  );

  it("sends such an Allow to this site's consent page whatever its query holds", async () => {
    for (const query of [
      "//evil.example/x",
      "#@evil.example",
      "\\evil.example",
      "x=1&next=https://evil.example",
    ]) {
      const res = await post("/oauth2/consent", { accept: true, oauth_query: query });
      const { url } = (await res.json()) as { url: string };
      expect(new URL(url).origin).toBe(WEB);
      expect(new URL(url).pathname).toBe("/consent");
    }
    const bare = await post("/oauth2/consent", { accept: true });
    expect(await bare.json()).toEqual({ url: `${WEB}/consent`, redirect: true });
  });

  it.each([
    ["another organization than the session's", () => ({ [CONSENT_ORGANIZATION_HEADER]: second })],
    ["none", () => ({})],
  ])("lets Deny through when it names %s", async (_, headers) => {
    await switchTo(first);
    const { clientId, query } = await consentQuery();
    const res = await post("/oauth2/consent", { accept: false, oauth_query: query }, headers());
    const url = res.headers.get("location") ?? ((await res.json()) as { url: string }).url;
    expect(new URL(url).searchParams.get("error")).toBe("access_denied");
    expect(await granted(clientId)).toEqual([]);
  });
});
