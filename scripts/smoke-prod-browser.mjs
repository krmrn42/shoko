// The browser half of the production smoke test (kb/infra.md, "Production smoke test").
// Signs in as the standing smoke-test account and does one thing a person would do.
//
//   node scripts/smoke-prod-browser.mjs sync      press "Sync now" on the smoke library
//   node scripts/smoke-prod-browser.mjs new-key   create a key for the agent (creating the
//                                                 agent if it is missing), store it in Secret
//                                                 Manager, revoke the agent's other keys
//                                                 and destroy the secret's older versions
//
// The password comes from Secret Manager and goes into the sign-in form; a new key goes from
// the page into Secret Manager. Neither is printed, written to disk or put on a command line.
// The last line of output is one JSON object; exit 0 means it worked, 3 means "Sync now" is
// cooling down (free plan: one manual sync an hour), anything else is a failure.
//
// Needs gcloud (signed in, able to read the two secrets) and playwright-core with a Chromium.
// The repository does not depend on Playwright: point PLAYWRIGHT_DIR at any directory whose
// node_modules has `playwright-core` or `playwright` (for example `npm i --prefix <scratch>
// playwright-core`), and SMOKE_CHROMIUM at a Chromium binary if Playwright cannot find its own.
/* global document */ // inside page.evaluate callbacks, which run in the browser
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

const PROJECT = process.env.SMOKE_PROJECT ?? "stillshoko";
const WEB = process.env.SMOKE_WEB_URL ?? "https://stillshoko.com";
const EMAIL = process.env.SMOKE_EMAIL ?? "sh+test@stillshoko.com";
const LIBRARY = process.env.SMOKE_LIBRARY ?? "testshoko/testpublic";
const AGENT = process.env.SMOKE_AGENT ?? "release-smoke";
const PASSWORD_SECRET = "smoke-test-password";
const KEY_SECRET = "smoke-test-agent-key";

const command = process.argv[2];
if (command !== "sync" && command !== "new-key") {
  console.error("usage: node scripts/smoke-prod-browser.mjs sync | new-key");
  process.exit(2);
}

const say = (message) => console.error(`smoke: ${message}`);
const gcloud = (args, options = {}) =>
  execFileSync("gcloud", [...args, "--project", PROJECT], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  });

function loadChromium() {
  const from = createRequire(join(process.env.PLAYWRIGHT_DIR ?? process.cwd(), "noop.js"));
  for (const name of ["playwright-core", "playwright"]) {
    try {
      return from(name).chromium;
    } catch {
      // try the next name
    }
  }
  console.error(
    "smoke: Playwright not found. Set PLAYWRIGHT_DIR to a directory with playwright-core in node_modules.",
  );
  process.exit(2);
}

const browser = await loadChromium().launch({
  headless: true,
  ...(process.env.SMOKE_CHROMIUM ? { executablePath: process.env.SMOKE_CHROMIUM } : {}),
});
let exitCode = 1;
try {
  const page = await browser.newPage();
  await signIn(page);
  const result = command === "sync" ? await syncNow(page) : await newKey(page);
  // Leave no session behind: every run would otherwise add one to the account.
  const signedOut = await page.evaluate(async () => {
    const response = await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return response.ok;
  });
  if (!signedOut) say("could not sign out; the session expires by itself");
  console.log(JSON.stringify(result));
  exitCode = result.ok ? 0 : (result.exit ?? 1);
} catch (error) {
  // Playwright errors can quote what was typed into a field: never print the message of a
  // failure that happened while a secret was on the page.
  console.error(`smoke: failed: ${error?.safe ? error.message : (error?.name ?? "error")}`);
} finally {
  await browser.close();
}
process.exit(exitCode);

function fail(message) {
  return Object.assign(new Error(message), { safe: true });
}

async function signIn(page) {
  await page.goto(`${WEB}/sign-in`, { waitUntil: "networkidle" });
  await page.fill("#email", EMAIL);
  await page.fill(
    "#password",
    gcloud(["secrets", "versions", "access", "latest", "--secret", PASSWORD_SECRET]),
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  try {
    await page.waitForURL(/\/app(\/|\?|$)/, { timeout: 30_000 });
  } catch {
    throw fail(`sign-in as ${EMAIL} did not reach /app (wrong password in ${PASSWORD_SECRET}?)`);
  }
  say(`signed in as ${EMAIL}`);
}

async function syncNow(page) {
  await page.goto(`${WEB}/app/libraries`, { waitUntil: "networkidle" });
  const link = page.getByRole("link", { name: LIBRARY, exact: true }).first();
  if ((await link.count()) === 0)
    throw fail(`no library named ${LIBRARY} in the smoke-test organization`);
  await link.click();
  await page.waitForURL(/\/app\/libraries\/[0-9a-f-]{36}/);
  const libraryId = /\/app\/libraries\/([0-9a-f-]{36})/.exec(page.url())[1];
  const button = page.getByRole("button", { name: "Sync now", exact: true });
  if ((await button.count()) === 0) throw fail("no Sync now button on the library page");
  if (await button.isDisabled()) {
    const next = /Next manual sync from (\d\d:\d\d) UTC/.exec(
      await page.locator("body").innerText(),
    );
    say(
      next
        ? `Sync now is cooling down until ${next[1]} UTC`
        : "Sync now is disabled (a sync is running)",
    );
    return { ok: false, exit: 3, libraryId, nextManualSync: next?.[1] ?? null };
  }
  const clickedAt = new Date().toISOString();
  await button.click();
  // Accepted when the button stops being pressable: a run is active or the cooldown started.
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Sync now")
        ?.disabled,
    undefined,
    { timeout: 30_000 },
  );
  say(`Sync now accepted for ${LIBRARY} (${libraryId}) at ${clickedAt}`);
  return { ok: true, libraryId, clickedAt };
}

async function newKey(page) {
  await page.goto(`${WEB}/app/agents`, { waitUntil: "networkidle" });
  const existing = page.getByRole("link", { name: AGENT, exact: true }).first();
  let created = false;
  if ((await existing.count()) > 0) {
    await existing.click();
  } else {
    // "Everyone" stays ticked: the agent reads what every person in the organization reads.
    const form = page.locator('form[aria-label="Create an agent"]');
    await form.locator('input[name="name"]').fill(AGENT);
    await form
      .locator('input[name="description"]')
      .fill("Release smoke test: reads the smoke library over MCP after a deploy");
    await form.locator('button[type="submit"]').click();
    created = true;
  }
  await page.waitForURL(/\/app\/agents\/[^/?]+/);
  const agentId = /\/app\/agents\/([^/?]+)/.exec(page.url())[1];

  const keyForm = page.locator('form[aria-label="Create a key"]');
  await keyForm
    .locator('input[name="name"]')
    .fill(`release smoke ${new Date().toISOString().slice(0, 10)}`);
  await keyForm.locator('button[type="submit"]').click();
  const hide = page.getByRole("button", { name: /Hide the key/ });
  await hide.waitFor({ timeout: 30_000 });
  const key = /shk_[A-Za-z0-9_-]+/.exec(
    await page.evaluate(
      () =>
        document.body.innerText +
        " " +
        [...document.querySelectorAll("input")].map((i) => i.value).join(" "),
    ),
  )?.[0];
  if (!key) throw fail("the page did not show a new key");
  const label = `…${key.slice(-4)}`; // the dashboard shows the same four characters

  const before = enabledVersions();
  gcloud(["secrets", "versions", "add", KEY_SECRET, "--data-file=-"], { input: key });
  const version = enabledVersions().find((v) => !before.includes(v));
  if (!version)
    throw fail(
      `could not add a version to ${KEY_SECRET}; the new key ${label} is unused: revoke it`,
    );
  await hide.click();
  say(`key ${label} of agent ${AGENT} stored as ${KEY_SECRET} version ${version}`);

  // The stored key is now the only one that should work: revoke the others, destroy old versions.
  let revoked = 0;
  for (;;) {
    await page.reload({ waitUntil: "networkidle" });
    const others = page.locator('button[aria-label^="Revoke key "]');
    const labels = await others.evaluateAll((buttons) =>
      buttons.map((b) => b.getAttribute("aria-label")),
    );
    const target = labels.find((l) => !l.endsWith(`…${key.slice(-4)}`));
    if (!target) break;
    await page.locator(`button[aria-label="${target}"]`).click();
    await page.getByRole("button", { name: "Revoke key", exact: true }).click();
    await page.waitForTimeout(1500);
    revoked += 1;
    if (revoked > 20) throw fail("more than 20 keys to revoke: look at the agent page");
  }
  for (const old of before) {
    // Destroyed, not disabled: a disabled version is still billed, and its key is revoked anyway.
    gcloud(["secrets", "versions", "destroy", old, "--secret", KEY_SECRET, "--quiet"]);
  }
  say(`revoked ${revoked} older key(s), destroyed ${before.length} older secret version(s)`);
  return {
    ok: true,
    agentId,
    agentCreated: created,
    key: label,
    version,
    revoked,
    destroyed: before.length,
  };
}

function enabledVersions() {
  return gcloud([
    "secrets",
    "versions",
    "list",
    KEY_SECRET,
    "--filter=state=ENABLED",
    "--format=value(name)",
  ])
    .split("\n")
    .filter(Boolean);
}
