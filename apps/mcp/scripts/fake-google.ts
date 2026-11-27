/**
 * The fake Google of the local stack (issue #62): `FakeGoogle` from @shoko/auth/testing over
 * HTTP. `pnpm stack up` starts it and points web at it (FAKE_GOOGLE_URL, GOOGLE_CLIENT_ID,
 * GOOGLE_CLIENT_SECRET), so "Continue with Google" on sign-in and sign-up leads to its
 * account chooser: the listed accounts below, any address typed in (verified by Google or
 * not), Cancel, or an error. Development only: it has no authentication and listens on
 * localhost.
 *
 *   PORT=3195 FAKE_GOOGLE_URL=http://localhost:3195 GOOGLE_CLIENT_ID=shoko-stack \
 *   GOOGLE_CLIENT_SECRET=... FAKE_GOOGLE_REDIRECT_URI=http://localhost:3100/api/auth/callback/google \
 *   pnpm --filter @shoko/mcp exec tsx scripts/fake-google.ts
 */
import { createServer } from "node:http";
import { FakeGoogle, type FakeGoogleAccount } from "@shoko/auth/testing";

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const port = Number(process.env.PORT ?? 3195);
const baseUrl = process.env.FAKE_GOOGLE_URL ?? `http://localhost:${port}`;

/** The chooser's accounts; each one is a different journey (see the dev-stack skill). */
const FAKE_GOOGLE_ACCOUNTS: FakeGoogleAccount[] = [
  // A Gmail address not registered in Shoko: a new account and organization.
  { name: "Gina Newcomer", email: "gina.newcomer@gmail.com" },
  // The seeded owner of Acme, who has a password; a Google Workspace account (hd), so
  // Google is authoritative for the address and opens that same account.
  { name: "Acme Owner", email: "owner@acme.test", hd: "acme.test" },
  // A DIFFERENT Google account with the same address (issue #87): what the next holder of
  // a re-issued Workspace address looks like. It is added to the same Shoko account, and
  // Settings lists both.
  {
    name: "Acme Owner (new Workspace)",
    email: "owner@acme.test",
    hd: "acme.test",
    sub: "fake-second-acme-owner",
  },
  // Google has not verified this address: refused.
  { name: "Una Unverified", email: "una.unverified@gmail.com", emailVerified: false },
  // An address Shoko refuses for sign-up (not ASCII): refused.
  { name: "José Accent", email: "josé.accent@gmail.com" },
  // A Google account made on another provider's mailbox (no hd): Google is not
  // authoritative for it, so it is told to use email and a password.
  { name: "Olga Otherbox", email: "olga@otherbox.test" },
];

const google = new FakeGoogle({
  baseUrl,
  clientId: required("GOOGLE_CLIENT_ID"),
  clientSecret: required("GOOGLE_CLIENT_SECRET"),
  redirectUri: required("FAKE_GOOGLE_REDIRECT_URI"),
  accounts: FAKE_GOOGLE_ACCOUNTS,
});

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(name, value);
    }
    const method = req.method ?? "GET";
    const request = new Request(new URL(req.url ?? "/", baseUrl), {
      method,
      headers,
      ...(method === "GET" || method === "HEAD" ? {} : { body: Buffer.concat(chunks) }),
    });
    google
      .handle(request)
      .then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      })
      .catch((error: unknown) => {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: (error as Error).message }));
      });
  });
}).listen(port, process.env.HOST ?? "127.0.0.1", () => {
  console.log(JSON.stringify({ message: "fake google listening", port, baseUrl }));
});
