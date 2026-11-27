import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { SignJWT } from "jose";

/**
 * A fake Google for sign-in (issue #62): the two endpoints Better Auth's Google provider
 * calls, behind Google's paths, with an account chooser instead of Google's own pages.
 *
 *   GET  /o/oauth2/v2/auth            the chooser: listed accounts (two may share one
 *                                     address: different Google accounts, issue #87), any
 *                                     address with any account id, Cancel, an error
 *   GET  /o/oauth2/v2/auth/continue   the choice: redirects back with a code or an error
 *   POST /token                       code + PKCE verifier + client secret -> ID token
 *
 * It checks what Google checks (client, exact redirect URI, PKCE, single-use codes), so a
 * request Google would refuse is refused here too. `FAKE_GOOGLE_URL` points Shoko at it in
 * the local stack and in tests; configuration refuses that variable in production and off
 * localhost. It has no authentication of its own: whoever reaches it signs in as anyone.
 */

export interface FakeGoogleAccount {
  email: string;
  name: string;
  /** Google's `email_verified` claim; true unless stated. */
  emailVerified?: boolean;
  /**
   * Google's `hd` claim: the Google Workspace domain of the account. Absent for a Gmail
   * account and for a Google account made on another provider's address.
   */
  hd?: string;
  /** Google's stable account id; derived from the address unless stated. */
  sub?: string;
  picture?: string;
}

export interface FakeGoogleOptions {
  /** The fake's own base URL (FAKE_GOOGLE_URL). */
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  /** The one authorised redirect URI, as registered in Google Cloud. */
  redirectUri: string;
  /** Accounts the chooser lists. Any other address can be typed in. */
  accounts?: FakeGoogleAccount[];
}

/** What the person does on the chooser. */
export type FakeGoogleChoice =
  | { account: FakeGoogleAccount }
  /** "Cancel": Google answers `access_denied`. */
  | "cancel"
  /** Google fails: `server_error`. */
  | "error";

export const FAKE_GOOGLE_AUTHORIZE_PATH = "/o/oauth2/v2/auth";
export const FAKE_GOOGLE_TOKEN_PATH = "/token";

const subFor = (email: string) =>
  `fake-${createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 20)}`;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem}li{margin:.5rem 0}input{font:inherit;padding:.25rem}fieldset{margin-top:1.5rem}</style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`,
    {
      status,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    },
  );

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

interface Grant {
  account: FakeGoogleAccount;
  challenge: string;
  redirectUri: string;
}

export class FakeGoogle {
  readonly accounts: FakeGoogleAccount[];
  private readonly codes = new Map<string, Grant>();

  constructor(private readonly options: FakeGoogleOptions) {
    this.accounts = options.accounts ?? [];
  }

  /** Why Google would refuse this authorization request, or null. */
  private refusal(query: URLSearchParams): string | null {
    if (query.get("client_id") !== this.options.clientId) return "invalid_client";
    if (query.get("redirect_uri") !== this.options.redirectUri) return "redirect_uri_mismatch";
    if (query.get("response_type") !== "code") return "unsupported_response_type";
    if (!query.get("state")) return "invalid_request: state is missing";
    if (query.get("code_challenge_method") !== "S256" || !query.get("code_challenge"))
      return "invalid_request: a PKCE S256 challenge is required";
    const scopes = (query.get("scope") ?? "").split(" ");
    if (!["openid", "email", "profile"].every((s) => scopes.includes(s)))
      return "invalid_scope: openid, email and profile are required";
    return null;
  }

  /**
   * Where the browser goes after `choice` on the chooser of `authorizeUrl` (the URL Shoko
   * sent the browser to). Tests call this in place of clicking.
   */
  choose(authorizeUrl: string | URL, choice: FakeGoogleChoice): string {
    const query = new URL(authorizeUrl).searchParams;
    const refusal = this.refusal(query);
    if (refusal) throw new Error(`The fake Google refuses this request: ${refusal}`);
    const back = new URL(this.options.redirectUri);
    back.searchParams.set("state", query.get("state")!);
    if (choice === "cancel") back.searchParams.set("error", "access_denied");
    else if (choice === "error") back.searchParams.set("error", "server_error");
    else {
      const code = randomBytes(24).toString("base64url");
      this.codes.set(code, {
        account: choice.account,
        challenge: query.get("code_challenge")!,
        redirectUri: this.options.redirectUri,
      });
      back.searchParams.set("code", code);
    }
    return back.toString();
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return page(
        "Fake Google",
        "<p>Sign-in with Google in this stack comes here. Start from Shoko's sign-in page.</p>",
      );
    }
    if (request.method === "GET" && url.pathname === FAKE_GOOGLE_AUTHORIZE_PATH) {
      return this.chooser(url);
    }
    if (request.method === "GET" && url.pathname === `${FAKE_GOOGLE_AUTHORIZE_PATH}/continue`) {
      return this.continue(url);
    }
    if (request.method === "POST" && url.pathname === FAKE_GOOGLE_TOKEN_PATH) {
      return this.token(request);
    }
    return json({ error: "not_found" }, 404);
  }

  private chooser(url: URL): Response {
    const refusal = this.refusal(url.searchParams);
    if (refusal) return page("Error 400", `<p>${escapeHtml(refusal)}</p>`, 400);
    const next = (extra: Record<string, string>) => {
      const query = new URLSearchParams(url.searchParams);
      for (const [key, value] of Object.entries(extra)) query.set(`fake_${key}`, value);
      return escapeHtml(`${FAKE_GOOGLE_AUTHORIZE_PATH}/continue?${query.toString()}`);
    };
    // Listed accounts are chosen by their place in the list, not by address: two of them
    // can be different Google accounts (different `sub`) that hold the same address.
    const accounts = this.accounts
      .map(
        (a, index) =>
          `<li><a href="${next({ account: String(index) })}">${escapeHtml(a.name)} (${escapeHtml(a.email)})</a>${a.emailVerified === false ? " (address not verified by Google)" : ""}${a.hd ? ` (Google Workspace: ${escapeHtml(a.hd)})` : ""}${a.sub ? ` (Google account id: ${escapeHtml(a.sub)})` : ""}</li>`,
      )
      .join("");
    const hidden = [...url.searchParams]
      .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
      .join("");
    return page(
      "Choose an account",
      `<p>This is the fake Google of a local Shoko stack. Nothing here is real.</p>
<ul>${accounts}</ul>
<form method="get" action="${FAKE_GOOGLE_AUTHORIZE_PATH}/continue">${hidden}
<fieldset><legend>Use another account</legend>
<p><label>Email <input name="fake_email" type="email" required></label></p>
<p><label>Name <input name="fake_name" value="Fake Person"></label></p>
<p><label>Google account id <input name="fake_sub" placeholder="derived from the address"></label> (another id with the same address is another Google account)</p>
<p><label><input name="fake_workspace" type="checkbox" value="1"> A Google Workspace account (the address's domain is its hd claim)</label></p>
<p><label><input name="fake_unverified" type="checkbox" value="1"> Google has not verified this address</label></p>
<p><button type="submit">Continue</button></p></fieldset></form>
<p><a href="${next({ deny: "1" })}">Cancel</a> · <a href="${next({ fail: "1" })}">Make Google fail</a></p>`,
    );
  }

  private continue(url: URL): Response {
    const query = url.searchParams;
    const refusal = this.refusal(query);
    if (refusal) return page("Error 400", `<p>${escapeHtml(refusal)}</p>`, 400);
    const email = query.get("fake_email")?.trim();
    const sub = query.get("fake_sub")?.trim();
    const listed = /^\d+$/.test(query.get("fake_account") ?? "")
      ? this.accounts[Number(query.get("fake_account"))]
      : undefined;
    const choice: FakeGoogleChoice | null = query.get("fake_deny")
      ? "cancel"
      : query.get("fake_fail")
        ? "error"
        : listed
          ? { account: listed }
          : email
            ? {
                // A typed address is the listed account with that address and no id of its
                // own, unless an account id was typed too.
                account: (sub
                  ? undefined
                  : this.accounts.find((a) => a.email === email && !a.sub)) ?? {
                  email,
                  name: query.get("fake_name")?.trim() || "Fake Person",
                  emailVerified: !query.get("fake_unverified"),
                  ...(query.get("fake_workspace") ? { hd: email.split("@").pop()! } : {}),
                  ...(sub ? { sub } : {}),
                },
              }
            : null;
    if (!choice) return page("Error 400", "<p>Choose an account.</p>", 400);
    return new Response(null, { status: 302, headers: { location: this.choose(url, choice) } });
  }

  private async token(request: Request): Promise<Response> {
    const body = new URLSearchParams(await request.text());
    let clientId = body.get("client_id");
    let clientSecret = body.get("client_secret");
    const basic = request.headers.get("authorization")?.match(/^Basic (.+)$/i)?.[1];
    if (basic) {
      const [id = "", secret = ""] = Buffer.from(basic, "base64").toString("utf8").split(":");
      clientId = decodeURIComponent(id);
      clientSecret = decodeURIComponent(secret);
    }
    if (
      clientId !== this.options.clientId ||
      !same(clientSecret ?? "", this.options.clientSecret)
    ) {
      return json({ error: "invalid_client" }, 401);
    }
    if (body.get("grant_type") !== "authorization_code") {
      return json({ error: "unsupported_grant_type" }, 400);
    }
    const code = body.get("code") ?? "";
    const grant = this.codes.get(code);
    // A code works once, whatever comes of this request.
    this.codes.delete(code);
    const challenge = createHash("sha256")
      .update(body.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      !grant ||
      grant.redirectUri !== body.get("redirect_uri") ||
      !same(challenge, grant.challenge)
    ) {
      return json({ error: "invalid_grant" }, 400);
    }
    const { account } = grant;
    const now = Math.floor(Date.now() / 1000);
    // Better Auth reads the ID token it got straight from the token endpoint without
    // checking its signature (as OpenID Connect allows there), so any key will do.
    const idToken = await new SignJWT({
      email: account.email,
      email_verified: account.emailVerified !== false,
      name: account.name,
      ...(account.hd ? { hd: account.hd } : {}),
      ...(account.picture ? { picture: account.picture } : {}),
    })
      .setProtectedHeader({ alg: "HS256", kid: "fake-google" })
      .setIssuer("https://accounts.google.com")
      .setAudience(this.options.clientId)
      .setSubject(account.sub ?? subFor(account.email))
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(new TextEncoder().encode(this.options.clientSecret));
    return json({
      access_token: `fake-access-${randomBytes(12).toString("hex")}`,
      expires_in: 3600,
      scope: "openid email profile",
      token_type: "Bearer",
      id_token: idToken,
    });
  }
}
