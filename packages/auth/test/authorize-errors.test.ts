/**
 * Issue #113 (#69, D17): the authorization endpoint sends nobody to the address of a client
 * the person has not approved. Before, a link on stillshoko.com could send anyone to any
 * https site: one anonymous registration naming `https://mallory.example/cb`, then an
 * authorization request with an unknown scope (or no PKCE, `prompt=none`,
 * `response_type=token`, ...) answered `302 https://mallory.example/cb?error=...` with no
 * sign-in and no consent. Better Auth 1.7.27 sends such errors to the request's
 * `redirect_uri` before it looks at the session.
 *
 * Now such an answer lands on Shoko's error page unless the person approved the client:
 * the same check that lets a valid request skip the consent page (`clientApproved`,
 * `packages/auth/src/client-approval.ts`). Through Better Auth's real endpoints, against
 * Postgres, for a dynamically registered client and for a Client ID Metadata Document one.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { parseConfig } from "@shoko/config";
import { schema } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { registrationRedirectAllowed } from "../src/registration-redirects";
import { AUTH_ERROR_PATH, createAuth } from "../src/server";

// The metadata fetch serves one publisher's document: a web address on its own origin and
// a loopback one, as a vendor with a desktop and a web client registers.
const served = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@better-auth/cimd/node", () => ({
  fetchClientMetadataResource: async (url: string) => {
    const body = served.get(url);
    return body === undefined
      ? new Response("not found", { status: 404 })
      : new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" },
        });
  },
}));

const WEB = "http://web.test";
const t = await setupTestDatabase();
afterAll(() => t.close());
await t.truncateAll();
const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0113",
  WORKER_SHARED_SECRET: "test-worker-secret-0113",
  WEB_PUBLIC_URL: WEB,
  MCP_PUBLIC_URL: "http://localhost:3993",
});
const outbox: Array<{ to: string; text: string }> = [];
const auth = createAuth({
  config,
  db: t.db,
  nextjs: false,
  sendEmail: async (message) => void outbox.push(message),
});
const h = { auth, config, db: t.db, signUp };

interface Person {
  userId: string;
  cookie: string;
}

const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

/** Sign up, and open the emailed link in the same browser, which signs in (F1, N1). */
async function signUp(name: string): Promise<Person> {
  const email = `${name.toLowerCase()}-${randomBytes(4).toString("hex")}@example.test`;
  const signedUp = await auth.handler(
    new Request(`${WEB}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB },
      body: JSON.stringify({ name, email, password: "a-long-test-password" }),
    }),
  );
  expect(signedUp.ok).toBe(true);
  const link = outbox
    .filter((m) => m.to === email)
    .flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\S+/g) ?? [])
    .pop()!;
  const verified = await auth.handler(
    new Request(link, { redirect: "manual", headers: { cookie: cookiesOf(signedUp) } }),
  );
  const cookie = cookiesOf(verified);
  expect(cookie).toContain("session_token");
  const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
  return { userId: session!.user.id, cookie };
}

/** Press Allow on the consent page, naming the organization it shows: the session's. */
async function allowConsent(person: Person, oauthQuery: string) {
  const session = await auth.api.getSession({
    headers: new Headers({ cookie: person.cookie }),
    query: { disableCookieCache: true },
  });
  return auth.handler(
    new Request(`${WEB}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        cookie: person.cookie,
        "x-shoko-organization": String(session?.session.activeOrganizationId ?? ""),
      },
      body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
    }),
  );
}

/** The codes the error page has words for that this rule can send there. */
const PAGE_CODES = new Set([
  "invalid_scope",
  "invalid_request",
  "login_required",
  "interaction_required",
  "consent_required",
  "unsupported_response_type",
  "invalid_target",
  "request_not_supported",
]);

const LOOPBACK = "http://127.0.0.1:53682/callback";
const DCR_WEB = "https://mallory.example/cb";
const CIMD_ID = "https://docs.example.org/oauth/client.json";
const CIMD_WEB = "https://docs.example.org/cb";
served.set(CIMD_ID, {
  client_id: CIMD_ID,
  client_name: "Docs helper",
  redirect_uris: [CIMD_WEB, "http://127.0.0.1/callback"],
  token_endpoint_auth_method: "none",
});

interface Client {
  kind: string;
  id: string;
  /** The https address the error requests name. */
  web: string;
}

const clients: Client[] = [];

/**
 * A dynamically registered client holding `redirectUris`. `POST /oauth2/register` with no
 * session (anyone can) registers the addresses open registration accepts; since #295 it
 * refuses an address such as `https://mallory.example/cb`, so the rest are written to the
 * stored row, as a client registered before that rule still holds them.
 */
async function register(redirectUris: string[]): Promise<string> {
  const accepted = redirectUris.filter(registrationRedirectAllowed);
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Local docs helper",
        redirect_uris: accepted,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    }),
  );
  expect(res.status).toBe(201);
  const clientId = ((await res.json()) as { client_id: string }).client_id;
  if (accepted.length !== redirectUris.length) {
    await h.db
      .update(schema.oauthClients)
      .set({ redirectUris })
      .where(eq(schema.oauthClients.clientId, clientId));
  }
  return clientId;
}

beforeAll(async () => {
  clients.push(
    {
      kind: "a dynamically registered client",
      id: await register([LOOPBACK, DCR_WEB]),
      web: DCR_WEB,
    },
    { kind: "a CIMD client", id: CIMD_ID, web: CIMD_WEB },
  );
});

const cookieOf = (person: Person) => person.cookie;

/** A valid authorization request's parameters; `change` sets, or with null removes, some. */
function parameters(
  clientId: string,
  redirectUri: string,
  change: Record<string, string | null> = {},
): URLSearchParams {
  const verifier = randomBytes(32).toString("base64url");
  const params: Record<string, string | null> = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid offline_access libraries:read",
    state: "state-from-the-request",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: h.config.mcp.resource,
    ...change,
  };
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== null) out.set(key, value);
  return out;
}

const NAVIGATION = {
  Accept: "text/html",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Dest": "document",
};

interface Answer {
  status: number;
  location: string | null;
  /** Where the browser is sent: the Location, or the `url` of a JSON answer. */
  to: URL;
}

async function answerOf(res: Response): Promise<Answer> {
  const location = res.headers.get("location");
  const url = location ?? ((await res.json()) as { url: string }).url;
  return { status: res.status, location, to: new URL(url, WEB) };
}

/** `GET /oauth2/authorize`, as a browser navigation, signed in as `person` or not. */
async function authorize(
  person: Person | null,
  clientId: string,
  redirectUri: string,
  change: Record<string, string | null> = {},
): Promise<Answer> {
  const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
  url.search = parameters(clientId, redirectUri, change).toString();
  return answerOf(
    await h.auth.handler(
      new Request(url, {
        headers: person ? { ...NAVIGATION, cookie: cookieOf(person) } : NAVIGATION,
        redirect: "manual",
      }),
    ),
  );
}

const isConsentPage = (to: URL) => to.origin === WEB && to.pathname === "/consent";
const addressOf = (to: URL) => `${to.origin}${to.pathname}`;

/** The `error` of an answer at the client's address, in its query or its fragment. */
function errorAt(to: URL): string | null {
  return to.searchParams.get("error") ?? new URLSearchParams(to.hash.slice(1)).get("error");
}

/** The code at `redirectUri` (any port for the loopback one), else null. */
function codeAt(to: URL, redirectUri: string): string | null {
  const want = new URL(redirectUri);
  const loopback = want.hostname === "127.0.0.1";
  const same =
    to.protocol === want.protocol &&
    to.hostname === want.hostname &&
    to.pathname === want.pathname &&
    (loopback || to.port === want.port);
  return same ? to.searchParams.get("code") : null;
}

/** Show the consent page for `redirectUri` and press Allow there. */
async function allowAt(person: Person, clientId: string, redirectUri: string) {
  const { to } = await authorize(person, clientId, redirectUri);
  expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
  const res = await allowConsent(person, to.search.slice(1));
  const back = new URL(((await res.json()) as { url: string }).url);
  expect(codeAt(back, redirectUri), `expected a code, went to ${back}`).toBeTruthy();
}

/**
 * Shoko's error page, with the application wording and a code it has words for, and no
 * `Location` off Shoko's web host. Nothing of the request rides along: not its `state`,
 * not the error's description, not the address.
 */
function expectShokoErrorPage(answer: Answer) {
  if (answer.location !== null) expect(new URL(answer.location, WEB).origin).toBe(WEB);
  const { to } = answer;
  expect(`${to.origin}${to.pathname}`, `went to ${to}`).toBe(`${WEB}${AUTH_ERROR_PATH}`);
  expect(to.searchParams.get("from")).toBe("application");
  // apps/web/test/auth-error.test.ts: the page has words for each of these, and shows it.
  const code = to.searchParams.get("error");
  expect(PAGE_CODES.has(code ?? ""), `no words for ${code}`).toBe(true);
  for (const leaked of ["state", "error_description", "redirect_uri", "iss", "code"]) {
    expect(to.searchParams.has(leaked), leaked).toBe(false);
  }
  expect(to.toString()).not.toContain("mallory");
  expect(to.toString()).not.toContain("docs.example.org");
}

/** The seven requests Better Auth used to answer at the client's address before the session. */
const TRIGGERS: [string, Record<string, string | null>][] = [
  ["an unknown scope", { scope: "openid libraries:read bogus" }],
  ["no PKCE", { code_challenge: null, code_challenge_method: null }],
  ["prompt=none", { prompt: "none" }],
  ["response_type=token", { response_type: "token" }],
  ["a resource other than Shoko's MCP server", { resource: "https://other.example/mcp" }],
  ["code_challenge_method=plain", { code_challenge_method: "plain" }],
  ["a request object", { request: "eyJhbGciOiJub25lIn0.e30." }],
];

const CASES: [string, (client: Client) => Promise<Person | null>][] = [
  ["not signed in", async () => null],
  ["signed in, never approved the client", async () => h.signUp("Never")],
  [
    "approved the client at another of its registered addresses only",
    async (client) => {
      const person = await h.signUp("Elsewhere");
      await allowAt(person, client.id, LOOPBACK);
      return person;
    },
  ],
];

describe("an error before the person approved the client lands on Shoko's error page", () => {
  for (const [caseName, personFor] of CASES) {
    describe(caseName, () => {
      for (const [trigger, change] of TRIGGERS) {
        it.each([0, 1])(`${trigger}, client %#`, async (index) => {
          const client = clients[index]!;
          const person = await personFor(client);
          const answer = await authorize(person, client.id, client.web, change);
          expect(answer.status, client.kind).toBe(302);
          expectShokoErrorPage(answer);
        });
      }
    });
  }

  it("for a POST to the endpoint too", async () => {
    const person = await h.signUp("Poster");
    const client = clients[0]!;
    const res = await h.auth.handler(
      new Request(
        `${WEB}/api/auth/oauth2/authorize?${new URLSearchParams({ resource: h.config.mcp.resource })}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: WEB,
            cookie: cookieOf(person),
            ...NAVIGATION,
          },
          body: parameters(client.id, client.web, { scope: "openid bogus" }),
          redirect: "manual",
        },
      ),
    );
    const answer = await answerOf(res);
    expectShokoErrorPage(answer);
  });

  it("for a request that asks for JSON, whose answer is a `url` instead of a Location", async () => {
    const person = await h.signUp("Fetcher");
    const client = clients[1]!;
    const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
    url.search = parameters(client.id, client.web, { scope: "openid bogus" }).toString();
    const res = await h.auth.handler(
      new Request(url, {
        headers: { Accept: "application/json", cookie: cookieOf(person) },
        redirect: "manual",
      }),
    );
    expect(res.headers.get("location")).toBeNull();
    const answer = await answerOf(res);
    expect(answer.status).toBe(200);
    expectShokoErrorPage(answer);
  });

  it("for a client that asks without a session as JSON", async () => {
    const client = clients[0]!;
    const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
    url.search = parameters(client.id, client.web, { prompt: "none" }).toString();
    const res = await h.auth.handler(
      new Request(url, { headers: { Accept: "application/json" }, redirect: "manual" }),
    );
    expect(res.headers.get("location")).toBeNull();
    expectShokoErrorPage(await answerOf(res));
  });
});

describe("once the person approved the client at that address, its errors go to it as before", () => {
  let person: Person;
  const client = () => clients[0]!;
  beforeAll(async () => {
    person = await h.signUp("Approver");
    await allowAt(person, client().id, DCR_WEB);
  });

  // What Better Auth answers there, as on main before #113.
  it.each([
    ["an unknown scope", "invalid_scope", "query"],
    ["no PKCE", "invalid_request", "query"],
    ["response_type=token", "unsupported_response_type", "fragment"],
    ["a resource other than Shoko's MCP server", "invalid_target", "query"],
    ["code_challenge_method=plain", "invalid_request", "query"],
    ["a request object", "request_not_supported", "query"],
  ] as const)("%s: %s at the client's address", async (trigger, code, where) => {
    const change = TRIGGERS.find(([name]) => name === trigger)![1];
    const { to, status } = await authorize(person, client().id, DCR_WEB, change);
    expect(status).toBe(302);
    expect(addressOf(to)).toBe(DCR_WEB);
    const params = where === "query" ? to.searchParams : new URLSearchParams(to.hash.slice(1));
    expect(params.get("error")).toBe(code);
    expect(params.get("state")).toBe("state-from-the-request");
    expect(codeAt(to, DCR_WEB)).toBeNull();
  });

  it("prompt=none: a code at the client's address, no page", async () => {
    const { to } = await authorize(person, client().id, DCR_WEB, { prompt: "none" });
    expect(codeAt(to, DCR_WEB), `went to ${to}`).toBeTruthy();
  });

  it("a valid request: a code at the client's address, no page", async () => {
    const { to } = await authorize(person, client().id, DCR_WEB);
    expect(codeAt(to, DCR_WEB), `went to ${to}`).toBeTruthy();
  });
});

/**
 * One definition of "approved the client": for the same client, person, session and
 * address, an error goes to the client's address exactly when a valid request gets a code
 * without the consent page.
 */
describe("an error goes to the client exactly when a valid request skips the consent page", () => {
  const post = (person: Person, path: string, body: unknown) =>
    h.auth.handler(
      new Request(`${WEB}/api/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(person) },
        body: JSON.stringify(body),
      }),
    );

  /** A new organization of the person's; creating it makes it the session's. */
  async function newOrganization(person: Person, name: string) {
    const res = await post(person, "/organization/create", {
      name,
      slug: `${name.toLowerCase()}-${randomBytes(3).toString("hex")}`,
    });
    expect(res.status).toBe(200);
  }

  const STATES: [string, boolean, (person: Person, clientId: string) => Promise<void>][] = [
    [
      "allowed at this address in the session's organization",
      true,
      async (person, clientId) => allowAt(person, clientId, DCR_WEB),
    ],
    [
      "allowed at another registered address only",
      false,
      async (person, clientId) => allowAt(person, clientId, LOOPBACK),
    ],
    [
      "allowed only in another of the person's organizations",
      false,
      async (person, clientId) => {
        await allowAt(person, clientId, DCR_WEB);
        await newOrganization(person, "Other");
      },
    ],
    [
      "allowed in two of the person's organizations",
      false,
      async (person, clientId) => {
        await allowAt(person, clientId, DCR_WEB);
        await newOrganization(person, "Second");
        await allowAt(person, clientId, DCR_WEB);
      },
    ],
    [
      "allowed, then the client's registered addresses changed",
      false,
      async (person, clientId) => {
        await allowAt(person, clientId, DCR_WEB);
        await h.db
          .update(schema.oauthClients)
          .set({ redirectUris: [LOOPBACK, DCR_WEB, "https://mallory.example/other"] })
          .where(eq(schema.oauthClients.clientId, clientId));
      },
    ],
    [
      "allowed before #145, with no address recorded",
      false,
      async (person, clientId) => {
        await allowAt(person, clientId, DCR_WEB);
        await h.db
          .update(schema.oauthConsents)
          .set({ approvedRedirectUris: null, registeredRedirectUris: null })
          .where(
            and(
              eq(schema.oauthConsents.clientId, clientId),
              eq(schema.oauthConsents.userId, person.userId),
            ),
          );
      },
    ],
  ];

  it.each(STATES)("%s: to the client %s", async (_state, approved, arrange) => {
    const person = await h.signUp("Agree");
    // A client of its own: one state's registration change must not reach another's.
    const clientId = await register([LOOPBACK, DCR_WEB]);
    await arrange(person, clientId);

    const valid = await authorize(person, clientId, DCR_WEB);
    const skippedThePage = codeAt(valid.to, DCR_WEB) !== null;
    expect(skippedThePage, `valid request went to ${valid.to}`).toBe(approved);
    if (!approved) expect(isConsentPage(valid.to), `went to ${valid.to}`).toBe(true);

    for (const [trigger, change] of TRIGGERS) {
      if (trigger === "prompt=none") continue; // not an error once approved: a code
      const errored = await authorize(person, clientId, DCR_WEB, change);
      const toTheClient = addressOf(errored.to) === DCR_WEB && errorAt(errored.to) !== null;
      expect(toTheClient, `${trigger} went to ${errored.to}`).toBe(skippedThePage);
      if (!toTheClient) expectShokoErrorPage(errored);
    }
  });
});
