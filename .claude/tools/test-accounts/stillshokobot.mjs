#!/usr/bin/env node
// Act on GitHub's web pages as `stillshokobot`, the one GitHub account agents test with (D29, #218).
//
//   node .claude/tools/test-accounts/stillshokobot.mjs setup   # the owner, once: sign in, add a passkey, save a token
//   node .claude/tools/test-accounts/stillshokobot.mjs check   # anyone: is the session, the passkey and the token good?
//
// From a Playwright script (release, journey-tester):
//
//   import { openAsBot, ensureSignedIn, confirmAccessIfAsked } from "<repo>/.claude/tools/test-accounts/stillshokobot.mjs";
//   const { context, page } = await openAsBot();          // headless by default
//   await ensureSignedIn(page);                            // the saved session, else the passkey
//   ...                                                    // GitHub pages, as stillshokobot
//   await context.close();
//
// Three things on this machine, none ever printed (README.md in this folder):
//   - a Chromium profile the owner signed in once: the session cookie;
//   - a passkey registered on the account and held by a virtual security key that Chromium's
//     DevTools protocol provides, so a lapsed session or GitHub's "Confirm access" is answered
//     without a password or a 2FA code;
//   - a classic token with the `repo` scope, for what the REST API can do.
// One browser at a time: Chromium locks a profile while it is open.

import { createRequire } from "node:module";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const LOGIN = "stillshokobot";
const CONFIG = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
export const PATHS = {
  profile: join(CONFIG, "shoko/browser/stillshokobot"),
  passkey: join(CONFIG, "shoko/github/stillshokobot-passkey.json"),
  token: join(CONFIG, "shoko/github/stillshokobot-token"),
};
const RP_ID = "github.com";

function playwright() {
  const require = createRequire(new URL("../../../package.json", import.meta.url));
  try {
    return require("playwright-core");
  } catch {
    throw new Error("playwright-core is not installed in this checkout: run pnpm install");
  }
}

function chromiumPath() {
  const named = process.env.E2E_CHROMIUM;
  if (named) return named;
  const found = ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find(existsSync);
  if (!found) throw new Error("No Chromium: set E2E_CHROMIUM to a Chromium or Chrome binary.");
  return found;
}

function readPasskey() {
  if (!existsSync(PATHS.passkey)) return null;
  const c = JSON.parse(readFileSync(PATHS.passkey, "utf8"));
  if (c.rpId !== RP_ID || !c.credentialId || !c.privateKey) throw new Error(`${PATHS.passkey} is not a github.com passkey`);
  return c;
}

function writePrivate(path, text) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
}

const attached = new WeakMap();

/** A virtual security key on this page, holding the saved passkey if there is one. */
export async function attachAuthenticator(page, credential) {
  if (attached.has(page)) return attached.get(page);
  const done = (async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable", { enableUI: false });
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    if (credential) {
      // The signature counter must grow from one use to the next, or a site may take the key
      // for a clone. Seconds since 1970 grow without anything written back to the file.
      await cdp.send("WebAuthn.addCredential", {
        authenticatorId,
        credential: { ...credential, signCount: Math.floor(Date.now() / 1000) },
      });
    }
    return { cdp, authenticatorId };
  })();
  attached.set(page, done);
  return done;
}

/** Chromium on stillshokobot's profile, every page with the virtual security key. */
export async function openAsBot({ headless = true, withPasskey = true } = {}) {
  mkdirSync(PATHS.profile, { recursive: true, mode: 0o700 });
  chmodSync(PATHS.profile, 0o700);
  const credential = withPasskey ? readPasskey() : null;
  const { chromium } = playwright();
  let context;
  try {
    context = await chromium.launchPersistentContext(PATHS.profile, { headless, executablePath: chromiumPath() });
  } catch (e) {
    throw new Error(`Could not open stillshokobot's profile (another browser may have it open): ${e.message.split("\n")[0]}`, {
      cause: e,
    });
  }
  context.on("page", (p) => void attachAuthenticator(p, credential).catch(() => {}));
  const page = context.pages()[0] ?? (await context.newPage());
  await Promise.all(context.pages().map((p) => attachAuthenticator(p, credential)));
  return { context, page };
}

/** The login GitHub shows this page as signed in, or null. */
export async function signedInAs(page) {
  await page.goto("https://github.com/", { waitUntil: "domcontentloaded" });
  return (await page.locator('meta[name="user-login"]').getAttribute("content").catch(() => null)) || null;
}

/** Signed in as stillshokobot: by the saved session, else by the passkey. Returns how. */
export async function ensureSignedIn(page) {
  const who = await signedInAs(page);
  if (who === LOGIN) return "session";
  if (who) throw new Error(`The profile is signed in as ${who}, not ${LOGIN}.`);
  if (!readPasskey()) throw new Error(`The session lapsed and there is no passkey: the owner runs setup.`);
  await page.goto("https://github.com/login", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /passkey/i }).first().click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login") && !u.pathname.startsWith("/session"), {
    timeout: 30_000,
  });
  if ((await signedInAs(page)) !== LOGIN) throw new Error("Signing in with the passkey failed: the owner runs setup.");
  return "passkey";
}

/** Answer GitHub's "Confirm access" (sudo mode) with the passkey, if the page asks. */
export async function confirmAccessIfAsked(page) {
  const asked = await page.getByRole("heading", { name: /confirm access/i }).isVisible().catch(() => false);
  if (!asked) return false;
  await page.getByRole("button", { name: /passkey/i }).first().click();
  await page.waitForLoadState("domcontentloaded");
  return true;
}

async function tokenLogin() {
  if (!existsSync(PATHS.token)) return null;
  const token = readFileSync(PATHS.token, "utf8").trim();
  const r = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
  });
  if (!r.ok) return `HTTP ${r.status}`;
  const scopes = r.headers.get("x-oauth-scopes") ?? "";
  return `${(await r.json()).login} (scopes: ${scopes || "none"})`;
}

function readSecret(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error("setup needs a terminal"));
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let s = "";
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          return resolve(s.trim());
        }
        if (c === "\u0003") {
          stdin.setRawMode(false);
          process.exit(130);
        }
        s = c === "\u007f" ? s.slice(0, -1) : s + c;
      }
    };
    stdin.on("data", onData);
  });
}

async function poll(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`Gave up waiting for ${what}.`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function setup() {
  // A fresh security key: a passkey saved by an earlier setup is replaced, not reused.
  const { context, page } = await openAsBot({ headless: false, withPasskey: false });
  try {
    console.log(`1. In the window: sign in to GitHub as ${LOGIN} (password and 2FA, as usual).`);
    await page.goto("https://github.com/login");
    await poll(
      async () => (await page.locator('meta[name="user-login"]').getAttribute("content", { timeout: 1000 })) === LOGIN,
      15 * 60_000,
      `the sign-in as ${LOGIN}`,
    );
    console.log("   Signed in. The session stays in the profile.");

    console.log('2. In the window: under "Passkeys", choose "Add a passkey" and confirm.');
    console.log("   The window's own virtual security key answers; no device prompt appears.");
    await page.goto("https://github.com/settings/security");
    const { cdp, authenticatorId } = await attachAuthenticator(page, null);
    const cred = await poll(
      async () => {
        const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
        return credentials.find((c) => c.rpId === RP_ID && c.isResidentCredential) ?? null;
      },
      15 * 60_000,
      "the passkey",
    );
    const { credentialId, isResidentCredential, rpId, privateKey, userHandle } = cred;
    writePrivate(PATHS.passkey, JSON.stringify({ credentialId, isResidentCredential, rpId, privateKey, userHandle }));
    console.log(`   Passkey saved to ${PATHS.passkey} (mode 600).`);

    console.log("3. In the window: create the classic token (scope `repo` is ticked), then copy it.");
    await page.goto("https://github.com/settings/tokens/new?scopes=repo&description=shoko-agents");
    const token = await readSecret("   Paste the token here (not shown) and press Enter: ");
    if (!/^gh[pousr]_[A-Za-z0-9]{20,}$/.test(token)) throw new Error("That is not a GitHub token; nothing saved.");
    writePrivate(PATHS.token, token + "\n");
    console.log(`   Token saved to ${PATHS.token} (mode 600).`);
  } finally {
    await context.close();
  }
  return check();
}

async function check() {
  let ok = true;
  const { context, page } = await openAsBot();
  try {
    console.log(`browser: signed in as ${LOGIN} by ${await ensureSignedIn(page)}`);
  } catch (e) {
    ok = false;
    console.log(`browser: ${e.message}`);
  } finally {
    await context.close();
  }
  const t = await tokenLogin().catch((e) => e.message);
  if (!t || !t.startsWith(`${LOGIN} `)) ok = false;
  console.log(`token: ${t ?? `none at ${PATHS.token}`}`);
  return ok;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cmd = process.argv[2];
  const run = cmd === "setup" ? setup : cmd === "check" ? check : null;
  if (!run) {
    console.error("usage: stillshokobot.mjs setup|check");
    process.exit(2);
  }
  run().then(
    (ok) => process.exit(ok === false ? 1 : 0),
    (e) => {
      console.error(`stillshokobot: ${e.message}`);
      process.exit(1);
    },
  );
}
