/**
 * Issue #99: a client the person allowed in more than one of their organizations is never
 * connected without the consent page, which names the organization at that moment. Before,
 * reconnecting it gave a code at once for whichever organization the session held (the one
 * the dashboard last showed), so its agent could answer from libraries the person did not
 * mean. A client allowed in exactly one organization, with the session on it, still
 * connects at once. Through Better Auth's real endpoints, against Postgres.
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { AUTH_ERROR_PATH } from "@shoko/auth";
import { CONSENT_ORGANIZATION_CHANGED, CONSENT_ORGANIZATION_HEADER } from "@shoko/auth/constants";
import { schema } from "@shoko/db";
import { setupDashboardTest, WEB } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
type Person = Awaited<ReturnType<Harness["signUp"]>>;

const REDIRECT_URI = "http://127.0.0.1:8765/callback";

let h: Harness;

const post = (cookie: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  h.auth.handler(
    new Request(`${WEB}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie, origin: WEB, ...headers },
      body: JSON.stringify(body),
    }),
  );

async function activeNow(cookie: string): Promise<string> {
  const session = await h.auth.api.getSession({
    headers: new Headers({ cookie }),
    query: { disableCookieCache: true },
  });
  return session!.session.activeOrganizationId as string;
}

async function switchTo(person: Person, organizationId: string) {
  const cookie = person.headers.get("cookie")!;
  const res = await post(cookie, "/organization/set-active", { organizationId });
  expect(res.status).toBe(200);
  expect(await activeNow(cookie)).toBe(organizationId);
}

async function createOrganization(person: Person, name: string): Promise<string> {
  const res = await post(person.headers.get("cookie")!, "/organization/create", {
    name,
    slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${randomBytes(3).toString("hex")}`,
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

/** A new application (dynamic client registration, as Cursor or Claude Code does). */
async function registerClient(): Promise<string> {
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "An agent",
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
      }),
    }),
  );
  return ((await res.json()) as { client_id: string }).client_id;
}

/** Where a browser is sent, from a redirect or from Better Auth's `{ url }` answer. */
async function destination(res: Response): Promise<URL> {
  const location = res.headers.get("location") ?? ((await res.json()) as { url: string }).url;
  return new URL(location, WEB);
}

interface Start {
  verifier: string;
  /** Where the authorization request sent the browser. */
  to: URL;
}

/** The client opens the authorization request in the browser holding `cookie` (or none). */
async function authorize(
  clientId: string,
  cookie: string | null,
  extra: Record<string, string> = {},
): Promise<Start> {
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: "openid libraries:read",
    state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: h.config.mcp.resource,
    ...extra,
  }).toString();
  const res = await h.auth.handler(
    new Request(url, {
      headers: {
        ...(cookie ? { cookie } : {}),
        Accept: "text/html",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Dest": "document",
      },
      redirect: "manual",
    }),
  );
  return { verifier, to: await destination(res) };
}

function isConsentPage(to: URL): boolean {
  return to.origin === WEB && to.pathname === "/consent";
}

function codeOf(to: URL): string | null {
  return `${to.origin}${to.pathname}` === REDIRECT_URI ? to.searchParams.get("code") : null;
}

/** Press Allow on the consent page at `page`, which shows `shown`. */
async function allow(person: Person, page: URL, shown: string): Promise<Response> {
  return post(
    person.headers.get("cookie")!,
    "/oauth2/consent",
    { accept: true, oauth_query: page.search.slice(1) },
    { [CONSENT_ORGANIZATION_HEADER]: shown },
  );
}

/** The `org` of the access token the client gets for `code`. */
async function tokenOrganization(clientId: string, code: string, verifier: string) {
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
        resource: h.config.mcp.resource,
      }),
    }),
  );
  const body = (await res.json()) as { access_token?: string };
  expect(res.status, JSON.stringify(body)).toBe(200);
  const claims = JSON.parse(
    Buffer.from(body.access_token!.split(".")[1]!, "base64url").toString("utf8"),
  ) as { org?: string };
  return claims.org;
}

/**
 * Connect `clientId` through the consent page with the session on `organizationId`: the
 * page is shown, Allow names it, and the token is for it.
 */
async function connectThroughPage(person: Person, clientId: string, organizationId: string) {
  await switchTo(person, organizationId);
  const { verifier, to } = await authorize(clientId, person.headers.get("cookie"));
  expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
  const code = codeOf(await destination(await allow(person, to, organizationId)));
  expect(code).toBeTruthy();
  expect(await tokenOrganization(clientId, code!, verifier)).toBe(organizationId);
}

/** The organizations the client was allowed in, from the stored consents. */
async function allowedIn(person: Person, clientId: string): Promise<(string | null)[]> {
  const rows = await h.db
    .select({ referenceId: schema.oauthConsents.referenceId })
    .from(schema.oauthConsents)
    .where(
      and(
        eq(schema.oauthConsents.clientId, clientId),
        eq(schema.oauthConsents.userId, person.userId),
      ),
    );
  return rows.map((row) => row.referenceId).sort();
}

beforeAll(async () => {
  h = await setupDashboardTest();
});

describe("a client allowed in exactly one organization", () => {
  it("connects at once when the session is on that organization, as before", async () => {
    const person = await h.signUp("Oneorg");
    const a = person.organizationId;
    await createOrganization(person, "Unused Co");
    const clientId = await registerClient();
    await connectThroughPage(person, clientId, a);

    const { verifier, to } = await authorize(clientId, person.headers.get("cookie"));
    const code = codeOf(to);
    expect(code, `expected a code at once, went to ${to}`).toBeTruthy();
    expect(await tokenOrganization(clientId, code!, verifier)).toBe(a);
  });

  it("shows the page when the session is on another organization, as before", async () => {
    const person = await h.signUp("Otherorg");
    const a = person.organizationId;
    const b = await createOrganization(person, "Bee Co");
    const clientId = await registerClient();
    await connectThroughPage(person, clientId, a);
    await switchTo(person, b);
    const { to } = await authorize(clientId, person.headers.get("cookie"));
    expect(isConsentPage(to)).toBe(true);
  });
});

describe("a client allowed in two of the person's organizations", () => {
  let person: Person;
  let a: string;
  let b: string;
  let clientId: string;

  beforeAll(async () => {
    person = await h.signUp("Twoorg");
    a = person.organizationId;
    b = await createOrganization(person, "Second Co");
    clientId = await registerClient();
    await connectThroughPage(person, clientId, a);
    await connectThroughPage(person, clientId, b);
    expect(await allowedIn(person, clientId)).toEqual([a, b].sort());
  });

  it.each([
    ["the first", () => a],
    ["the second", () => b],
  ])(
    "shows the consent page with the session on %s, and the token is for the organization Allow named",
    async (_, organization) => {
      await connectThroughPage(person, clientId, organization());
      // Nothing new was granted: the same two organizations.
      expect(await allowedIn(person, clientId)).toEqual([a, b].sort());
    },
  );

  it("never gives a code without the page, also after the dashboard switched", async () => {
    // The person worked in B, then the client reconnects: before #99 it got B at once.
    await switchTo(person, a);
    await switchTo(person, b);
    for (let i = 0; i < 2; i++) {
      const { to } = await authorize(clientId, person.headers.get("cookie"));
      expect(isConsentPage(to)).toBe(true);
      expect(codeOf(to)).toBeNull();
    }
  });

  it("refuses an Allow for an organization the session no longer holds, as for a new client", async () => {
    await switchTo(person, a);
    const { to } = await authorize(clientId, person.headers.get("cookie"));
    expect(isConsentPage(to)).toBe(true);
    await switchTo(person, b);
    const refused = await allow(person, to, a);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code?: string }).code).toBe(CONSENT_ORGANIZATION_CHANGED);
    expect(refused.headers.get("location")).toBeNull();
  });

  // Issue #113: on Shoko's error page, not at the client's address: a client allowed in two
  // organizations is not approved until the person names one.
  it("answers prompt=none with an error for the client, never a code", async () => {
    await switchTo(person, a);
    const { to } = await authorize(clientId, person.headers.get("cookie"), { prompt: "none" });
    expect(`${to.origin}${to.pathname}`).toBe(`${WEB}${AUTH_ERROR_PATH}`);
    expect(to.searchParams.get("code")).toBeNull();
    expect(to.searchParams.get("error")).toBe("interaction_required");
  });

  it("shows the page after signing in from the authorization request too", async () => {
    // Signed out: the request goes to sign-in, which carries it on once signed in.
    const { to: signInPage } = await authorize(clientId, null);
    expect(signInPage.pathname).toBe("/sign-in");
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB },
        body: JSON.stringify({
          email: person.email,
          password: "a-long-test-password",
          oauth_query: signInPage.search.slice(1),
        }),
      }),
    );
    expect(res.status).toBe(200);
    const to = await destination(res);
    expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
  });

  it("is decided per client: another client allowed only in A still connects at once", async () => {
    const other = await registerClient();
    await connectThroughPage(person, other, a);
    const { verifier, to } = await authorize(other, person.headers.get("cookie"));
    const code = codeOf(to);
    expect(code, `expected a code at once, went to ${to}`).toBeTruthy();
    expect(await tokenOrganization(other, code!, verifier)).toBe(a);
  });
});

describe("a request whose client is not plain", () => {
  it("shows the page when the query and the body name different clients", async () => {
    // The client allowed in one organization would connect at once; a request that also
    // names another client is not decided by either, so the person is asked.
    const person = await h.signUp("Twoclients");
    const a = person.organizationId;
    const clientId = await registerClient();
    const decoy = await registerClient();
    await connectThroughPage(person, clientId, a);
    const verifier = randomBytes(32).toString("base64url");
    const params = {
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      scope: "openid libraries:read",
      state: "s",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: h.config.mcp.resource,
    };
    const query = new URLSearchParams({ client_id: decoy, resource: h.config.mcp.resource });
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/authorize?${query}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          cookie: person.headers.get("cookie")!,
          Origin: WEB,
          Accept: "text/html",
        },
        body: new URLSearchParams(params),
        redirect: "manual",
      }),
    );
    const to = await destination(res);
    expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
    // The page is for the client the body named, which the endpoint authorizes.
    expect(new URLSearchParams(to.search).get("client_id")).toBe(clientId);
  });
});

describe("organizations the person has left do not count", () => {
  it("connects at once when the only other organization allowed is one the person left", async () => {
    const person = await h.signUp("Leaver");
    const a = person.organizationId;
    const host = await h.signUp("Hostorg");
    await h.join(person, host.organizationId, "member");
    const clientId = await registerClient();
    await connectThroughPage(person, clientId, a);
    await connectThroughPage(person, clientId, host.organizationId);
    await switchTo(person, a);
    // With both still the person's, the page is shown.
    expect(isConsentPage((await authorize(clientId, person.headers.get("cookie"))).to)).toBe(true);

    const left = await post(person.headers.get("cookie")!, "/organization/leave", {
      organizationId: host.organizationId,
    });
    expect(left.status).toBe(200);
    const { verifier, to } = await authorize(clientId, person.headers.get("cookie"));
    const code = codeOf(to);
    expect(code, `expected a code at once, went to ${to}`).toBeTruthy();
    expect(await tokenOrganization(clientId, code!, verifier)).toBe(a);
  });
});
