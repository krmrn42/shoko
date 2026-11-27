// Journey for issue #87 on the local stack, headless. Usage: node journey.mjs <web url> <out dir>
import { chromium } from "/home/data/repos/github.com/krmrn42/shoko/.claude/worktrees/identities-87/node_modules/playwright-core/index.mjs";

const [WEB, OUT] = process.argv.slice(2);
const PASSWORD = "shoko-dev-password";
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM });
const steps = [];
const consoleErrors = [];
const step = (did, saw, ok) => {
  steps.push({ did, saw, verdict: ok ? "pass" : "FAIL" });
  console.log(`${ok ? "PASS" : "FAIL"} | ${did} | ${saw}`);
};
async function context(options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() === "error" && !/Content Security Policy/.test(m.text())) { consoleErrors.push(m.text()); const t = m.text(); const i = Math.max(0, t.indexOf("spellCheck") - 100); console.log("CONSOLE", page.url(), t.slice(0, 200), "...", t.slice(i, i + 1500)); }
  });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  return { ctx, page };
}
/** Continue with Google on the sign-in page, choosing by the chooser's link text or typing. */
async function withGoogle(page, choice) {
  await page.goto(`${WEB}/sign-in`);
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.waitForURL(/o\/oauth2\/v2\/auth/);
  if (typeof choice === "string") await page.getByRole("link", { name: choice, exact: true }).click();
  else {
    await page.getByLabel("Email").fill(choice.email);
    await page.getByLabel("Name").fill(choice.name);
    if (choice.sub) await page.getByLabel("Google account id").fill(choice.sub);
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await page.waitForURL((u) => !u.toString().includes("/o/oauth2/"));
  await page.waitForLoadState("networkidle");
}
async function withPassword(page, email) {
  await page.goto(`${WEB}/sign-in`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app/);
}
const section = (page) => page.locator("section#sign-in");
const allRows = async (page) =>
  (await section(page).locator("li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
// The ways in: every row but the last one, "Other browsers".
const rows = async (page) => (await allRows(page)).filter((r) => !r.startsWith("Other browsers"));
const status = (page) => section(page).getByRole("status");
const focusIsOnStatus = (page) => page.evaluate(() => document.activeElement?.getAttribute("role") === "status");
async function settings(page) {
  await page.goto(`${WEB}/app/settings/account`);
  await section(page).waitFor();
  await section(page).scrollIntoViewIfNeeded();
}
const shot = async (page, name) => {
  await page.waitForTimeout(400);
  await section(page).screenshot({ path: `${OUT}/${name}.png` }).catch(async () => page.screenshot({ path: `${OUT}/${name}.png` }));
};

// 1. The seeded owner (password account) signs in with Google: first identity.
const first = await context();
await withGoogle(first.page, "Acme Owner (owner@acme.test)");
step("owner@acme.test: Continue with Google as 'Acme Owner'", `landed ${new URL(first.page.url()).pathname}`, first.page.url().includes("/app"));
await settings(first.page);
let list = await rows(first.page);
step("Settings, Ways to sign in", list.join(" || "), list.length === 2 && /Password.*Set/.test(list[0]) && /Google: Acme Owner.*This browser/.test(list[1]));

// 2. A different Google account with the same address: linked to the same account.
const second = await context();
await withGoogle(second.page, "Acme Owner (new Workspace) (owner@acme.test)");
step("second browser: Continue with Google as 'Acme Owner (new Workspace)', same address", `landed ${new URL(second.page.url()).pathname}`, second.page.url().includes("/app"));
await settings(second.page);
list = await rows(second.page);
step("Settings lists the password and both Google accounts, this browser's marked", list.join(" || "),
  list.length === 3 && /Google: Acme Owner Added/.test(list[1]) && /new Workspace\).*This browser/.test(list[2]));
const org = await second.page.locator("body").innerText();
step("it is the same Shoko account (Acme)", /Acme/.test(org) ? "Acme shown" : "Acme missing", /Acme/.test(org));
await shot(second.page, "01-list-desktop-light");
await second.page.screenshot({ path: `${OUT}/01b-settings-page-desktop-light.png`, fullPage: true });

// 3. The first identity and the password still work (nothing was taken away).
await first.page.goto(`${WEB}/app`);
step("first browser still signed in", new URL(first.page.url()).pathname, first.page.url().endsWith("/app") || first.page.url().includes("/app"));
const pw = await context();
await withPassword(pw.page, "owner@acme.test");
step("password sign-in still works", new URL(pw.page.url()).pathname, pw.page.url().includes("/app"));

// 4. Keyboard and screen reader: the password browser removes 'Acme Owner' with the keyboard only.
await settings(pw.page);
const removeButton = section(pw.page).getByRole("button", { name: "Remove: Google: Acme Owner", exact: true });
await removeButton.focus();
step("Remove button: accessible name and state", `aria-expanded=${await removeButton.getAttribute("aria-expanded")}`, (await removeButton.getAttribute("aria-expanded")) === "false");
await pw.page.keyboard.press("Enter");
const field = pw.page.getByLabel("Your Shoko password, to confirm it is you");
await field.waitFor();
const focused = await pw.page.evaluate(() => document.activeElement?.getAttribute("name"));
step("Enter opens the confirmation; focus is in the password field", `focused field: ${focused}`, focused === "password");
const ring = await field.evaluate((el) => getComputedStyle(el).outlineStyle + " " + getComputedStyle(el).outlineWidth);
step("visible focus on the field", ring, !/none|0px/.test(ring));
await shot(pw.page, "02-remove-password-desktop-light");
let posts = 0;
pw.page.on("request", (r) => { if (r.method() === "POST") posts++; });
await pw.page.keyboard.press("Enter");
const empty = pw.page.getByRole("alert").filter({ hasText: "Enter your password" });
await empty.waitFor();
step("empty password: answered at the field, without a request", `${(await empty.innerText()).trim()}; POSTs sent: ${posts}`, posts === 0);
await pw.page.keyboard.type("not-the-password");
await pw.page.keyboard.press("Enter");
const alert = pw.page.getByRole("alert").filter({ hasText: "That is not your password" });
await alert.waitFor();
step("wrong password: field error announced (role=alert), nothing removed", (await alert.innerText()).trim(), (await rows(pw.page)).length === 3);
await shot(pw.page, "03-remove-wrong-password-desktop-light");
await field.fill("still-not-the-password");
await pw.page.getByRole("button", { name: "Remove this Google account" }).click();
await pw.page.getByRole("alert").filter({ hasText: "That is not your password" }).waitFor();
await pw.page.waitForTimeout(300);
const afterClick = await pw.page.evaluate(() => document.activeElement?.getAttribute("name") ?? document.activeElement?.tagName);
step("wrong password sent with a mouse click: focus is in the field to correct, not on the page", String(afterClick), afterClick === "password");
await field.fill("");
await field.focus();
await pw.page.keyboard.type(PASSWORD);
await pw.page.keyboard.press("Enter");
await section(pw.page).getByText("Removed", { exact: true }).waitFor();
await status(pw.page).filter({ hasText: "Removed Google: Acme Owner" }).waitFor();
step("after Remove: the result is in a status region and keyboard focus is on it", (await status(pw.page).innerText()).trim(), await focusIsOnStatus(pw.page));
const told = (await status(pw.page).innerText()).trim();
step("the result line says the email was sent (it was)", told, /We emailed you about it\.$/.test(told));
await section(pw.page).getByRole("button", { name: /^Remove: / }).click();
const cleared = (await status(pw.page).innerText()).trim();
step("starting another action clears the earlier result", JSON.stringify(cleared), cleared === "");
await section(pw.page).getByRole("button", { name: /^Cancel: / }).click();
list = await rows(pw.page);
step("right password: removed, listed as Removed with Allow again", list.join(" || "), /Removed/.test(list[2] + list[1]) && list.some((r) => /Allow again/.test(r)));
await shot(pw.page, "04-removed-desktop-light");

// 5. Every other browser was signed out; the removed identity cannot sign in; the other can.
await first.page.goto(`${WEB}/app/settings/account`);
step("first browser (the removed identity's session) is signed out", new URL(first.page.url()).pathname, first.page.url().includes("/sign-in"));
const removed = await context();
await withGoogle(removed.page, "Acme Owner (owner@acme.test)");
const said = await removed.page.getByRole("alert").first().innerText().catch(() => "");
step("removed Google account tries to sign in", `${new URL(removed.page.url()).pathname}: ${said.replace(/\s+/g, " ").slice(0, 140)}`, removed.page.url().includes("/sign-in") && /was removed from your Shoko account/.test(said));
await removed.page.screenshot({ path: `${OUT}/05-removed-identity-refused-desktop-light.png` });
const other = await context();
await withGoogle(other.page, "Acme Owner (new Workspace) (owner@acme.test)");
step("the other Google account still signs in", new URL(other.page.url()).pathname, other.page.url().includes("/app"));

// 5b. Other browsers: the count, and one control to sign them all out.
await settings(pw.page);
const othersRow = (await allRows(pw.page)).find((r) => r.startsWith("Other browsers"));
step("Settings says how many other browsers are signed in", othersRow, /1 other browser is signed in/.test(othersRow ?? ""));
await section(pw.page).getByRole("button", { name: "Sign out everywhere else" }).click();
await pw.page.getByLabel("Your Shoko password, to confirm it is you").fill(PASSWORD);
await shot(pw.page, "05b-sign-out-everywhere-desktop-light");
await pw.page.getByRole("button", { name: "Sign out every other browser" }).click();
await status(pw.page).filter({ hasText: "Every other browser was signed out" }).waitFor();
await section(pw.page).getByText("No other browser is signed in").waitFor();
const afterOut = (await allRows(pw.page)).find((r) => r.startsWith("Other browsers"));
step("Sign out everywhere else: announced, focus on the result, none left", `${afterOut} | focus on status: ${await focusIsOnStatus(pw.page)}`, /No other browser/.test(afterOut ?? "") && (await focusIsOnStatus(pw.page)));
await other.page.goto(`${WEB}/app`);
step("the other browser is signed out", new URL(other.page.url()).pathname, other.page.url().includes("/sign-in"));

// 6. Phone width and dark, on the list with a removed identity and an open confirmation.
const phone = await context({ viewport: { width: 390, height: 844 } });
await withPassword(phone.page, "owner@acme.test");
await settings(phone.page);
await shot(phone.page, "06-list-390-light");
await section(phone.page).getByRole("button", { name: /^Remove: / }).click();
await phone.page.getByLabel("Your Shoko password, to confirm it is you").waitFor();
await shot(phone.page, "07-remove-390-light");
const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
step("390 px: no horizontal scroll", `overflow ${overflow}px`, overflow <= 0);
const dark = await context({ colorScheme: "dark" });
await withPassword(dark.page, "owner@acme.test");
await settings(dark.page);
await section(dark.page).getByRole("button", { name: /^Allow again: / }).click();
await dark.page.getByLabel("Your Shoko password, to confirm it is you").waitFor();
await shot(dark.page, "08-allow-again-desktop-dark");
const darkPhone = await context({ colorScheme: "dark", viewport: { width: 390, height: 844 } });
await withPassword(darkPhone.page, "owner@acme.test");
await settings(darkPhone.page);
await shot(darkPhone.page, "09-list-390-dark");

// 7. Allow again, and the identity is added at its next sign-in.
await dark.page.getByLabel("Your Shoko password, to confirm it is you").fill(PASSWORD);
await dark.page.getByRole("button", { name: "Allow this Google account again" }).click();
await section(dark.page).getByText("Removed", { exact: true }).waitFor({ state: "detached" });
await status(dark.page).filter({ hasText: "Allowed Google: Acme Owner again" }).waitFor();
step("after Allow again: announced with what happens next, focus on the result", (await status(dark.page).innerText()).trim(), await focusIsOnStatus(dark.page));
await shot(dark.page, "08b-allowed-status-desktop-dark");
const back = await context();
await withGoogle(back.page, "Acme Owner (owner@acme.test)");
step("allowed again: the Google account signs in and is added", new URL(back.page.url()).pathname, back.page.url().includes("/app"));

// 8. An account with two Google identities and no password.
const pairEmail = `pair.${Date.now()}@gmail.com`;
const a = await context();
await withGoogle(a.page, { email: pairEmail, name: "Pair One" });
const b = await context();
await withGoogle(b.page, { email: pairEmail, name: "Pair Two", sub: `pair-two-${Date.now()}` });
await settings(b.page);
list = await rows(b.page);
step("Google-only account with two identities", list.join(" || "), /Password.*Not set/.test(list[0]) && list.length === 3);
// Its own identity: needs a sign-in with the other one.
await section(b.page).getByRole("button", { name: "Remove: Google: Pair Two" }).click();
await b.page.getByText("This account has no password, so confirm it is you with Google").waitFor();
await shot(b.page, "10-no-password-confirm-with-google-desktop-light");
step("removing the identity this browser signed in with asks for a sign-in with the other", "Continue with Google offered, no Remove", (await section(b.page).getByRole("button", { name: "Remove this Google account" }).count()) === 0);
await section(b.page).getByRole("button", { name: "Cancel: Google: Pair Two" }).click();
// The other identity: this browser's fresh sign-in is the proof.
await section(b.page).getByRole("button", { name: "Remove: Google: Pair One" }).click();
await b.page.getByText("which confirms it is you").waitFor();
await shot(b.page, "11-no-password-fresh-google-desktop-light");
await section(b.page).getByRole("button", { name: "Remove this Google account" }).click();
await section(b.page).getByText("The only way to sign in").waitFor();
list = await rows(b.page);
step("removed with the fresh Google sign-in as proof; the remaining one is the only way in", list.join(" || "), /Pair Two.*The only way to sign in/.test(list.join(" ")));
await shot(b.page, "12-only-way-in-desktop-light");
await a.page.goto(`${WEB}/app`);
step("the removed identity's browser is signed out", new URL(a.page.url()).pathname, a.page.url().includes("/sign-in"));

// 9. Text people chose, 80 unbroken characters: Google name, person's name, organization.
const LONG = "W".repeat(80);
const long = await context({ viewport: { width: 390, height: 844 } });
await withGoogle(long.page, { email: `long.${Date.now()}@gmail.com`, name: LONG });
await long.page.goto(`${WEB}/app/settings/account`);
await section(long.page).waitFor();
// Let the page hydrate before any screenshot: Playwright hides the caret with an inline
// style while it captures, and React reports that as a hydration mismatch if it is not done.
await long.page.waitForLoadState("networkidle");
await long.page.waitForTimeout(1500);
const wide = await long.page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, widest: Math.max(...[...document.querySelectorAll("main *")].map((e) => e.getBoundingClientRect().right)) }));
step("390 px, 80-character unbroken Google name, person and organization name: Settings does not scroll sideways", JSON.stringify(wide), wide.page <= wide.view && wide.widest <= wide.view + 1);
await long.page.screenshot({ path: `${OUT}/15-long-names-390-light-full.png`, fullPage: true });
await long.page.goto(`${WEB}/app/settings`);
await long.page.waitForLoadState("networkidle");
await long.page.waitForTimeout(1500);
const wideOrg = await long.page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));
step("390 px, the same names on Settings, Organization: no sideways scroll", JSON.stringify(wideOrg), wideOrg.page <= wideOrg.view);
await long.page.screenshot({ path: `${OUT}/15b-long-names-organization-390-light-full.png`, fullPage: true });
await long.page.goto(`${WEB}/app/settings/account`);
await section(long.page).waitFor();
await long.page.waitForLoadState("networkidle");
await shot(long.page, "16-long-name-section-390-light");

// 10. 320 px: nothing runs past the edge, the (empty) toast region included.
const narrow = await context({ viewport: { width: 320, height: 700 } });
await withPassword(narrow.page, "owner@acme.test");
await settings(narrow.page);
await narrow.page.waitForLoadState("networkidle");
const edges = await narrow.page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth, toastLeft: document.querySelector('[aria-live="polite"].fixed')?.getBoundingClientRect().left ?? null }));
step("320 px: no sideways scroll, the toast region starts inside the screen", JSON.stringify(edges), edges.page <= edges.view && edges.toastLeft !== null && edges.toastLeft >= 0);
await shot(narrow.page, "17-list-320-light");

step("browser console", consoleErrors.length ? consoleErrors.join(" | ").slice(0, 400) : "no errors", consoleErrors.length === 0);
await browser.close();
const failed = steps.filter((s) => s.verdict !== "pass");
console.log(`\n${steps.length - failed.length}/${steps.length} steps passed`);
process.exit(failed.length ? 1 : 0);
