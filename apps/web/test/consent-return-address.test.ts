/**
 * Issue #145 (auth sweep #108, finding M1, path A): a person's Allow covers only the return
 * address the consent page showed them. Before, it covered every redirect URI the client
 * had registered: one Allow on a loopback link ("A program on this computer. Allow only if
 * you just started it.") let a later link of the same client, naming another registered
 * URI such as `https://mallory.example/cb`, get a code there with no page, and that code
 * read the person's organization for 30 days.
 *
 * Now an authorization skips the page only for an address the person allowed for this
 * client, in this organization, while the client's registered addresses are the ones they
 * were when it was allowed. A loopback address is compared without its port, as Better Auth
 * matches it, so a CLI on a new port each run is not asked again. Through Better Auth's real
 * endpoints, against Postgres.
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { AUTH_ERROR_PATH, registrationRedirectAllowed } from "@shoko/auth";
import { schema } from "@shoko/db";
import { allowConsent, setupDashboardTest, WEB } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
type Person = Awaited<ReturnType<Harness["signUp"]>>;

const LOOPBACK = "http://127.0.0.1:53682/callback";
/** The same program on another port, as a CLI picks a new one each run. */
const LOOPBACK_OTHER_PORT = "http://127.0.0.1:61001/callback";
const ELSEWHERE = "https://mallory.example/cb";

let h: Harness;

const cookieOf = (person: Person) => person.headers.get("cookie")!;

/**
 * A dynamically registered client holding `redirectUris`: `POST /oauth2/register` with no
 * session, as the reviewer's `two-uris.mjs` does, with the addresses open registration
 * accepts. Since #295 it refuses `ELSEWHERE`, so the rest are written to the stored row, as
 * a client registered before that rule still holds them.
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
  if (accepted.length !== redirectUris.length) await reregister(clientId, redirectUris);
  return clientId;
}

/** Where an answer sends the browser: its Location, or the `url` of a JSON answer. */
async function destination(res: Response): Promise<URL> {
  const location = res.headers.get("location");
  if (location) return new URL(location, WEB);
  const body = (await res.json()) as { url?: string };
  return new URL(body.url!, WEB);
}

interface Started {
  verifier: string;
  to: URL;
}

/** The client's authorization link, opened in `person`'s browser. */
async function authorize(
  person: Person,
  clientId: string,
  redirectUri: string,
  extra: Record<string, string> = {},
): Promise<Started> {
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid offline_access libraries:read",
    state: "x",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: h.config.mcp.resource,
    ...extra,
  }).toString();
  const res = await h.auth.handler(
    new Request(url, {
      headers: {
        cookie: cookieOf(person),
        Accept: "text/html",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Dest": "document",
      },
      redirect: "manual",
    }),
  );
  return { verifier, to: await destination(res) };
}

const isConsentPage = (to: URL) => to.origin === WEB && to.pathname === "/consent";

/** The code in `to` when it is `redirectUri` (any port for a loopback one), else null. */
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

/** The redirect URI the consent page at `page` is for (what it names). */
const shownAddress = (page: URL) => page.searchParams.get("redirect_uri");

/** Show the page for `redirectUri`, press Allow, and return the code it gave there. */
async function allowAt(person: Person, clientId: string, redirectUri: string) {
  const { verifier, to } = await authorize(person, clientId, redirectUri);
  expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
  expect(shownAddress(to)).toBe(redirectUri);
  const back = await destination(await allowConsent(h.auth, cookieOf(person), to.search.slice(1)));
  const code = codeAt(back, redirectUri);
  expect(code, `expected a code at ${redirectUri}, went to ${back}`).toBeTruthy();
  return { code: code!, verifier };
}

/** Exchange a code; answers the token response's body. */
async function exchange(clientId: string, redirectUri: string, code: string, verifier: string) {
  const res = await h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        resource: h.config.mcp.resource,
      }),
    }),
  );
  const body = (await res.json()) as { access_token?: string; refresh_token?: string };
  expect(res.status, JSON.stringify(body)).toBe(200);
  return body;
}

function consentRows(person: Person, clientId: string) {
  const C = schema.oauthConsents;
  return h.db
    .select()
    .from(C)
    .where(and(eq(C.clientId, clientId), eq(C.userId, person.userId)));
}

/** The client's registered addresses change, as a refreshed metadata document changes them. */
async function reregister(clientId: string, redirectUris: string[]) {
  await h.db
    .update(schema.oauthClients)
    .set({ redirectUris, updatedAt: new Date() })
    .where(eq(schema.oauthClients.clientId, clientId));
}

beforeAll(async () => {
  h = await setupDashboardTest();
});

describe("(a) path A: one client, two addresses, Allow on the loopback one", () => {
  it("shows the page for the other address, which it names, and sends no code there", async () => {
    const victim = await h.signUp("Pathavictim");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(victim, clientId, LOOPBACK);

    // Link 2: the same client, the web address. Before #145: a code at mallory.example.
    const { to } = await authorize(victim, clientId, ELSEWHERE);
    expect(codeAt(to, ELSEWHERE)).toBeNull();
    expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
    expect(shownAddress(to)).toBe(ELSEWHERE);
  });

  // Before #113 the error went to mallory.example, an address the person never allowed.
  it("answers prompt=none for the other address with an error, never a code", async () => {
    const victim = await h.signUp("Pathanone");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(victim, clientId, LOOPBACK);
    const { to } = await authorize(victim, clientId, ELSEWHERE, { prompt: "none" });
    expect(`${to.origin}${to.pathname}`).toBe(`${WEB}${AUTH_ERROR_PATH}`);
    expect(to.searchParams.get("code")).toBeNull();
    expect(to.searchParams.get("error")).toBe("interaction_required");
  });

  it("covers the other address too once the person allows it there", async () => {
    const person = await h.signUp("Pathaboth");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    await allowAt(person, clientId, ELSEWHERE);
    for (const address of [LOOPBACK, ELSEWHERE]) {
      const { to } = await authorize(person, clientId, address);
      expect(codeAt(to, address), `expected a code at ${address}, went to ${to}`).toBeTruthy();
    }
  });

  it("is decided per organization: an address allowed in one is asked again in another", async () => {
    const person = await h.signUp("Pathaorgs");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    // Another organization of the person's, where the client is allowed only at ELSEWHERE.
    const created = await h.auth.handler(
      new Request(`${WEB}/api/auth/organization/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(person) },
        body: JSON.stringify({ name: "Other Co", slug: `other-${randomBytes(3).toString("hex")}` }),
      }),
    );
    expect(created.status).toBe(200);
    // Creating an organization makes it the active one.
    await allowAt(person, clientId, ELSEWHERE);
    // Two organizations allow it now, so #99 shows the page for either address.
    const { to } = await authorize(person, clientId, LOOPBACK);
    expect(isConsentPage(to)).toBe(true);
    const rows = await consentRows(person, clientId);
    expect(rows.map((r) => r.approvedRedirectUris).sort()).toEqual(
      [["http://127.0.0.1/callback"], [ELSEWHERE]].sort(),
    );
  });
});

describe("(b) path B: the client's addresses changed after the Allow", () => {
  it("shows the page, even for the address that was allowed", async () => {
    const victim = await h.signUp("Pathbvictim");
    const clientId = await register([LOOPBACK]);
    await allowAt(victim, clientId, LOOPBACK);

    await reregister(clientId, [LOOPBACK, ELSEWHERE]);
    for (const address of [ELSEWHERE, LOOPBACK]) {
      const { to } = await authorize(victim, clientId, address);
      expect(codeAt(to, address)).toBeNull();
      expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
      expect(shownAddress(to)).toBe(address);
    }
  });

  it("forgets what was allowed before the change once the person allows again", async () => {
    const person = await h.signUp("Pathbagain");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, ELSEWHERE);
    await reregister(clientId, [LOOPBACK, ELSEWHERE, "https://mallory.example/other"]);
    await allowAt(person, clientId, LOOPBACK);
    // The loopback address, allowed after the change, gets a code at once ...
    const again = await authorize(person, clientId, LOOPBACK);
    expect(codeAt(again.to, LOOPBACK)).toBeTruthy();
    // ... the web address, allowed only under the old registration, is asked again.
    const web = await authorize(person, clientId, ELSEWHERE);
    expect(isConsentPage(web.to)).toBe(true);
  });

  it("does not count the order of the addresses as a change", async () => {
    const person = await h.signUp("Pathborder");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    await reregister(clientId, [ELSEWHERE, LOOPBACK]);
    const { to } = await authorize(person, clientId, LOOPBACK);
    expect(codeAt(to, LOOPBACK), `expected a code at once, went to ${to}`).toBeTruthy();
  });
});

describe("(c) the allowed loopback address on another port", () => {
  it("gets a code at once, with no page", async () => {
    const person = await h.signUp("Pathcport");
    const clientId = await register([LOOPBACK]);
    await allowAt(person, clientId, LOOPBACK);
    const { verifier, to } = await authorize(person, clientId, LOOPBACK_OTHER_PORT);
    const code = codeAt(to, LOOPBACK_OTHER_PORT);
    expect(code, `expected a code at once, went to ${to}`).toBeTruthy();
    expect(to.port).toBe("61001");
    expect(
      (await exchange(clientId, LOOPBACK_OTHER_PORT, code!, verifier)).access_token,
    ).toBeTruthy();
  });

  it("does not stretch to another loopback path", async () => {
    const person = await h.signUp("Pathcpath");
    const other = "http://127.0.0.1:53682/elsewhere";
    const clientId = await register([LOOPBACK, other]);
    await allowAt(person, clientId, LOOPBACK);
    const { to } = await authorize(person, clientId, other);
    expect(isConsentPage(to)).toBe(true);
  });
});

describe("(d) the allowed address", () => {
  it("gets a code at once, with no page", async () => {
    const person = await h.signUp("Pathdsame");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, ELSEWHERE);
    const { verifier, to } = await authorize(person, clientId, ELSEWHERE);
    const code = codeAt(to, ELSEWHERE);
    expect(code, `expected a code at once, went to ${to}`).toBeTruthy();
    expect((await exchange(clientId, ELSEWHERE, code!, verifier)).access_token).toBeTruthy();
  });
});

describe("(e) a consent given before #145, with no allowed address recorded", () => {
  it("shows the page once on the next authorization, then gets a code at once", async () => {
    const person = await h.signUp("Pathebefore");
    const clientId = await register([LOOPBACK]);
    const first = await allowAt(person, clientId, LOOPBACK);
    const tokens = await exchange(clientId, LOOPBACK, first.code, first.verifier);
    // What a consent row from before the migration holds: nothing about addresses.
    await h.db
      .update(schema.oauthConsents)
      .set({ approvedRedirectUris: null, registeredRedirectUris: null })
      .where(
        and(
          eq(schema.oauthConsents.clientId, clientId),
          eq(schema.oauthConsents.userId, person.userId),
        ),
      );

    // Its refresh token keeps working: a refresh is not an authorization.
    const refreshed = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token!,
          client_id: clientId,
          resource: h.config.mcp.resource,
        }),
      }),
    );
    expect(refreshed.status, await refreshed.clone().text()).toBe(200);
    expect(((await refreshed.json()) as { access_token?: string }).access_token).toBeTruthy();

    // The next new authorization shows the page once ...
    const again = await authorize(person, clientId, LOOPBACK);
    expect(isConsentPage(again.to), `expected the consent page, went to ${again.to}`).toBe(true);
    await allowAt(person, clientId, LOOPBACK);
    // ... and after that, as (d).
    const { to } = await authorize(person, clientId, LOOPBACK);
    expect(codeAt(to, LOOPBACK), `expected a code at once, went to ${to}`).toBeTruthy();
  });

  it("records the allowed address, without its loopback port, and the registration it was allowed under", async () => {
    const person = await h.signUp("Pathestored");
    const clientId = await register([ELSEWHERE, LOOPBACK]);
    await allowAt(person, clientId, LOOPBACK);
    const [row] = await consentRows(person, clientId);
    expect(row!.referenceId).toBe(person.organizationId);
    expect(row!.approvedRedirectUris).toEqual(["http://127.0.0.1/callback"]);
    expect(row!.registeredRedirectUris).toEqual([LOOPBACK, ELSEWHERE].sort());
  });
});

describe("a request whose return address is not plain", () => {
  it("shows the page when the query and the body name different addresses", async () => {
    const person = await h.signUp("Twoaddresses");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    // The body (which the endpoint authorizes) names the allowed address, the query the
    // other: neither decides, so the person is asked.
    const verifier = randomBytes(32).toString("base64url");
    const body = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: LOOPBACK,
      scope: "openid offline_access libraries:read",
      state: "x",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: h.config.mcp.resource,
    });
    const query = new URLSearchParams({
      redirect_uri: ELSEWHERE,
      resource: h.config.mcp.resource,
    });
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/authorize?${query}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          cookie: cookieOf(person),
          Origin: WEB,
          Accept: "text/html",
        },
        body,
        redirect: "manual",
      }),
    );
    const to = await destination(res);
    expect(codeAt(to, ELSEWHERE)).toBeNull();
    expect(isConsentPage(to), `expected the consent page, went to ${to}`).toBe(true);
  });
});

describe("resuming an authorization by request (review of PR #267)", () => {
  it("is switched off, so a consent page's query cannot be turned into a code elsewhere", async () => {
    const person = await h.signUp("Continuer");
    const a = person.organizationId;
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    // In a new organization (it becomes the active one) the client has no consent, so
    // Better Auth sends the browser to its consent page, whose query it marks as resumable.
    const created = await h.auth.handler(
      new Request(`${WEB}/api/auth/organization/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(person) },
        body: JSON.stringify({ name: "Bee Co", slug: `bee-${randomBytes(3).toString("hex")}` }),
      }),
    );
    expect(created.status).toBe(200);
    const { to } = await authorize(person, clientId, ELSEWHERE);
    expect(isConsentPage(to)).toBe(true);
    // Back in A, where the client is allowed only at the loopback address.
    const back = await h.auth.handler(
      new Request(`${WEB}/api/auth/organization/set-active`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(person) },
        body: JSON.stringify({ organizationId: a }),
      }),
    );
    expect(back.status).toBe(200);
    const resumed = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/continue`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(person) },
        body: JSON.stringify({ postLogin: true, oauth_query: to.search.slice(1) }),
      }),
    );
    // Before: 200 with `https://mallory.example/cb?code=...`.
    expect(resumed.status).toBe(404);
    expect(await resumed.text()).not.toContain("mallory.example");
    const again = await authorize(person, clientId, ELSEWHERE);
    expect(codeAt(again.to, ELSEWHERE)).toBeNull();
    expect(isConsentPage(again.to)).toBe(true);
  });
});

/**
 * Better Auth also authorizes again after any answer that sets a session cookie and carries
 * a signed authorization query (sign-in, an organization switch from the consent page).
 * These pin that the rule decides those continuations too, so an upgrade that skips
 * `shouldRedirect` there fails here, as `/oauth2/continue` did (review of PR #267).
 */
describe("Better Auth's continuations with an address never allowed", () => {
  /** Where a continuation's answer sends the browser, if anywhere. */
  async function continuedTo(res: Response): Promise<URL | null> {
    const location = res.headers.get("location");
    if (location) return new URL(location, WEB);
    const body = (await res.json().catch(() => null)) as { url?: unknown } | null;
    return typeof body?.url === "string" ? new URL(body.url, WEB) : null;
  }

  it("an organization switch carrying the consent page's query gives no code", async () => {
    const person = await h.signUp("Switcher");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    const { to } = await authorize(person, clientId, ELSEWHERE);
    expect(isConsentPage(to)).toBe(true);
    // The client plugin adds the page's signed query to every POST made from the page.
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/organization/set-active`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(person) },
        body: JSON.stringify({
          organizationId: person.organizationId,
          oauth_query: to.search.slice(1),
        }),
      }),
    );
    expect(res.status).toBe(200);
    // Better Auth answers with where the authorization goes next: the page again.
    const next = await continuedTo(res);
    expect(next && codeAt(next, ELSEWHERE)).toBeNull();
    expect(next && isConsentPage(next), `expected the consent page, went to ${next}`).toBe(true);
  });

  it("signing in from the address's authorization link shows the page, no code", async () => {
    const person = await h.signUp("Signinlink");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    // Signed out, the link lands on sign-in with the signed query; signing in continues it.
    const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: ELSEWHERE,
      scope: "openid offline_access libraries:read",
      state: "x",
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
      resource: h.config.mcp.resource,
    }).toString();
    const signInPage = await destination(
      await h.auth.handler(
        new Request(url, {
          headers: {
            Accept: "text/html",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Dest": "document",
          },
          redirect: "manual",
        }),
      ),
    );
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
    const next = await continuedTo(res);
    expect(next && codeAt(next, ELSEWHERE)).toBeNull();
    expect(next && isConsentPage(next), `expected the consent page, went to ${next}`).toBe(true);
  });
});

describe("a session with no organization", () => {
  it("gets no code, as before, though the client is allowed at that address", async () => {
    const person = await h.signUp("Noorg");
    const clientId = await register([LOOPBACK]);
    await allowAt(person, clientId, LOOPBACK);
    await h.db
      .update(schema.sessions)
      .set({ activeOrganizationId: null })
      .where(eq(schema.sessions.userId, person.userId));
    const { to } = await authorize(person, clientId, LOOPBACK);
    expect(codeAt(to, LOOPBACK)).toBeNull();
  });
});

describe("what an Allow records", () => {
  it("records nothing for a Deny", async () => {
    const person = await h.signUp("Denier");
    const clientId = await register([LOOPBACK]);
    const { to } = await authorize(person, clientId, LOOPBACK);
    const denied = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/consent`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: WEB,
          cookie: cookieOf(person),
          "x-shoko-organization": person.organizationId,
        },
        body: JSON.stringify({ accept: false, oauth_query: to.search.slice(1) }),
      }),
    );
    expect((await destination(denied)).searchParams.get("error")).toBe("access_denied");
    expect(await consentRows(person, clientId)).toEqual([]);
  });

  it("records nothing for an Allow whose signed query was altered", async () => {
    const person = await h.signUp("Forger");
    const clientId = await register([LOOPBACK, ELSEWHERE]);
    await allowAt(person, clientId, LOOPBACK);
    const { to } = await authorize(person, clientId, ELSEWHERE);
    const forged = new URLSearchParams(to.search);
    forged.set("redirect_uri", LOOPBACK_OTHER_PORT);
    const res = await allowConsent(h.auth, cookieOf(person), forged.toString());
    expect(res.status).toBe(400);
    const [row] = await consentRows(person, clientId);
    expect(row!.approvedRedirectUris).toEqual(["http://127.0.0.1/callback"]);
  });
});
