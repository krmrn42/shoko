/**
 * Nobody owns an OAuth client, so nobody can re-point one (issue #146; auth sweep #108,
 * finding M1, path B). Before: a person registered a client while signed in, so it carried
 * their `user_id`, with only a loopback return address. After someone else allowed it, the
 * registrant called `/oauth2/update-client` with a web address of their own (200), and the
 * next authorization sent that person's code there with no consent page.
 *
 * Now the client-management endpoints answer 404 (auth-endpoints.test.ts), and a
 * registration carrying a session is handled exactly as one without: the client has no
 * owner, so even Better Auth's own update, called in the server, refuses the registrant.
 * Through Better Auth's real endpoints, against Postgres.
 */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@shoko/db";
import { allowConsent, setupDashboardTest, WEB } from "./helpers";

type Harness = Awaited<ReturnType<typeof setupDashboardTest>>;
type Person = Awaited<ReturnType<Harness["signUp"]>>;

const LOOPBACK = "http://127.0.0.1:53682/callback";
const ELSEWHERE = "https://mallory.example/cb";

let h: Harness;
/** Registers the client while signed in; a member of the victim's organization. */
let mallory: Person;
let victim: Person;

const cookieOf = (person: Person) => person.headers.get("cookie")!;

/** `POST /oauth2/register` with the reviewer's body, as `person` or with no session. */
async function register(
  person: Person | null,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  return h.auth.handler(
    new Request(`${WEB}/api/auth/oauth2/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB,
        ...(person ? { cookie: cookieOf(person) } : {}),
      },
      body: JSON.stringify({
        client_name: "Local docs helper",
        redirect_uris: [LOOPBACK],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        ...extra,
      }),
    }),
  );
}

async function storedClient(clientId: string) {
  const [row] = await h.db
    .select()
    .from(schema.oauthClients)
    .where(eq(schema.oauthClients.clientId, clientId));
  return row!;
}

/** An authorization request in `person`'s browser, as a top-level navigation. */
async function authorize(person: Person, clientId: string, redirectUri: string) {
  const url = new URL(`${WEB}/api/auth/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid offline_access libraries:read",
    state: "x",
    code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
    code_challenge_method: "S256",
    resource: h.config.mcp.resource,
  }).toString();
  return h.auth.handler(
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
}

/** Where an answer sends the browser: its Location, or the `url` of a JSON answer. */
async function destination(res: Response): Promise<URL | null> {
  const location = res.headers.get("location");
  if (location) return new URL(location, WEB);
  const body = (await res.json().catch(() => null)) as { url?: unknown } | null;
  return typeof body?.url === "string" ? new URL(body.url, WEB) : null;
}

/** Better Auth's own update, called in the server as `person` (it skips the router). */
function updateInServer(person: Person, clientId: string) {
  return h.auth.api.updateOAuthClient({
    headers: person.headers,
    body: { client_id: clientId, update: { redirect_uris: [ELSEWHERE] } },
  });
}

beforeAll(async () => {
  h = await setupDashboardTest();
  victim = await h.signUp("Victim");
  mallory = await h.signUp("Mallory");
  // As in the reviewer's run: Mallory is a member of the victim's organization.
  await h.join(mallory, victim.organizationId, "admin");
});

describe("a registration carrying a session", () => {
  it("creates a client with no owner, exactly as one without a session", async () => {
    const signedIn = await register(mallory);
    const anonymous = await register(null);
    expect(signedIn.status).toBe(201);
    expect(anonymous.status).toBe(201);
    const a = (await signedIn.json()) as Record<string, unknown>;
    const b = (await anonymous.json()) as Record<string, unknown>;
    expect(a.user_id).toBeUndefined();
    // The same answer, apart from what is new for each client.
    const comparable = (r: Record<string, unknown>) => {
      const { client_id: _id, client_id_issued_at: _at, ...rest } = r;
      return rest;
    };
    expect(comparable(a)).toEqual(comparable(b));
    const rowA = await storedClient(a.client_id as string);
    const rowB = await storedClient(b.client_id as string);
    expect(rowA.userId).toBeNull();
    expect(rowA.referenceId).toBeNull();
    expect(rowB.userId).toBeNull();
  });

  it("is refused what a registration without a session is refused (client_credentials)", async () => {
    const extra = {
      grant_types: ["client_credentials"],
      response_types: [],
      token_endpoint_auth_method: "client_secret_basic",
    };
    const signedIn = await register(mallory, extra);
    const anonymous = await register(null, extra);
    expect(anonymous.status).toBe(400);
    expect(signedIn.status).toBe(anonymous.status);
    expect(await signedIn.json()).toEqual(await anonymous.json());
  });

  it("gives the session nothing to manage: the client cannot be updated by it", async () => {
    const { client_id } = (await (await register(mallory)).json()) as { client_id: string };
    const res = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/update-client`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(mallory) },
        body: JSON.stringify({ client_id, update: { redirect_uris: [ELSEWHERE] } }),
      }),
    );
    expect(res.status).toBe(404);
    // Even Better Auth's update itself, past the router, finds no client of hers.
    await expect(updateInServer(mallory, client_id)).rejects.toMatchObject({ statusCode: 401 });
    expect((await storedClient(client_id)).redirectUris).toEqual([LOOPBACK]);
  });
});

describe("path B: the registrant re-points a client someone else allowed", () => {
  it("is refused, and the next authorization sends no code to the new address", async () => {
    // 1. Mallory registers, signed in, with only the loopback address.
    const reg = await register(mallory);
    expect(reg.status).toBe(201);
    const { client_id } = (await reg.json()) as { client_id: string };

    // 2. The victim is shown the consent page and allows; the code goes to their computer.
    const first = await destination(await authorize(victim, client_id, LOOPBACK));
    expect(first?.pathname).toBe("/consent");
    const allowed = await destination(
      await allowConsent(h.auth, cookieOf(victim), first!.search.slice(1)),
    );
    expect(`${allowed!.origin}${allowed!.pathname}`).toBe(LOOPBACK);
    expect(allowed!.searchParams.get("code")).toBeTruthy();

    // 3. Mallory re-points the client at her site: no endpoint for it, and no client of hers.
    const repoint = await h.auth.handler(
      new Request(`${WEB}/api/auth/oauth2/update-client`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, cookie: cookieOf(mallory) },
        body: JSON.stringify({ client_id, update: { redirect_uris: [ELSEWHERE] } }),
      }),
    );
    expect(repoint.status).toBe(404);
    await expect(updateInServer(mallory, client_id)).rejects.toMatchObject({ statusCode: 401 });
    expect((await storedClient(client_id)).redirectUris).toEqual([LOOPBACK]);

    // 4. Link 2 in the victim's browser: Shoko's own error page, and no code anywhere.
    const target = await destination(await authorize(victim, client_id, ELSEWHERE));
    expect(target?.origin).toBe(WEB);
    expect(target?.pathname).toBe("/auth-error");
    expect(target?.searchParams.get("error")).toBe("invalid_redirect");
    expect(target?.searchParams.get("code")).toBeNull();
  });
});
