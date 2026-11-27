// The "confirm with Google" round trip from Settings (issue #87). node journey2.mjs <web> <out>
import { chromium } from "/home/data/repos/github.com/krmrn42/shoko/.claude/worktrees/identities-87/node_modules/playwright-core/index.mjs";
const [WEB, OUT] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM });
let failed = 0;
const step = (did, saw, ok) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} | ${did} | ${saw}`); };
const email = `round.${Date.now()}@gmail.com`;
const sub2 = `round-two-${Date.now()}`;
async function choose(page, who) {
  await page.waitForURL(/o\/oauth2\/v2\/auth/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Name").fill(who.name);
  if (who.sub) await page.getByLabel("Google account id").fill(who.sub);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((u) => !u.toString().includes("/o/oauth2/"));
  await page.waitForLoadState("networkidle");
}
async function signIn(who) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${WEB}/sign-in`);
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await choose(page, who);
  return page;
}
await signIn({ name: "Round One" });
const page = await signIn({ name: "Round Two", sub: sub2 });
await page.goto(`${WEB}/app/settings/account`);
const section = page.locator("section#sign-in");
// Cancel at Google first: back on Settings with the reason.
await section.getByRole("button", { name: "Remove: Google: Round Two" }).click();
await section.getByRole("button", { name: "Continue with Google" }).click();
await page.waitForURL(/o\/oauth2\/v2\/auth/);
await page.getByRole("link", { name: "Cancel" }).click();
await page.waitForURL(/\/app\/settings\/account\?error=access_denied/);
const refused = section.getByRole("alert");
await refused.waitFor();
step("cancelled at Google: back on Settings with the reason", (await refused.innerText()).replace(/\s+/g, " "), /You cancelled at Google.*Nothing was changed and you are still signed in.*open the confirmation again below/.test((await refused.innerText()).replace(/\s+/g, " ")));
await page.waitForTimeout(400);
await section.screenshot({ path: `${OUT}/14-confirm-cancelled-desktop-light.png` });
await section.getByRole("button", { name: "Remove: Google: Round Two" }).click();
await section.getByRole("button", { name: "Continue with Google" }).click();
await choose(page, { name: "Round One" });
step("Continue with Google from Settings, as the other Google account", page.url().replace(WEB, ""), page.url().endsWith("/app/settings/account#sign-in"));
await section.waitFor();
const rows = (await section.locator("li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
step("back on Settings, this browser is now the other identity", rows.join(" || "), /Round One This browser/.test(rows.join(" ")));
await section.getByRole("button", { name: "Remove: Google: Round Two" }).click();
await page.getByText("which confirms it is you").waitFor();
await section.getByRole("button", { name: "Remove this Google account" }).click();
await section.getByText("Removed", { exact: true }).waitFor();
const after = (await section.locator("li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
step("removed without a password, proved by the fresh Google sign-in", after.join(" || "), /Round One.*The only way to sign in/.test(after.join(" ")) && /Round Two Removed/.test(after.join(" ")));
await page.waitForTimeout(400);
await section.screenshot({ path: `${OUT}/13-after-confirm-with-google-desktop-light.png` });
// Keyboard only: Tab reaches each control of the section in order.
await section.getByRole("button", { name: "Allow again: Google: Round Two" }).focus();
await page.keyboard.press("Enter");
await page.getByText("which confirms it is you").waitFor();
await page.keyboard.press("Tab");
const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
step("keyboard: Tab from the toggle reaches the confirmation's button", String(focused), focused === "Allow this Google account again");
await browser.close();
process.exit(failed ? 1 : 0);
