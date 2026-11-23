/**
 * The moving parts of the Stripe test-mode run (../stripe-e2e.ts): the local stack with
 * Stripe switched on, one clock for Stripe and the apps, webhook delivery, the browser, the
 * database, and cleanup of everything the run creates in Stripe.
 *
 * Rules it keeps:
 * - Test mode only. The key comes from stripe-test-key.ts; every object the run creates is
 *   checked to be `livemode: false`.
 * - It creates customers, subscriptions (through Checkout or the API) and test clocks, all
 *   tagged (`TAG` in metadata, `NAME_PREFIX` in names and addresses), and deletes them on
 *   exit. Products, prices, the meter and the portal configuration are only read.
 * - No webhook endpoint is created. Stripe cannot reach a local stack and no Stripe CLI is
 *   needed: events are read from the API and posted to the web app signed with the stack's
 *   own secret, which also lets a step choose the order and repeat a delivery.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { HANDLED_EVENT_TYPES } from "@shoko/billing";
import { createStripeClient, type Stripe } from "@shoko/billing/stripe";
import { createDb, schema, type Database } from "@shoko/db";
import { CookieJar } from "../../test/flow";
import { SEED_PASSWORD, isLocalUrl, type SeedResult } from "../stack-seed";
import { findStandingObjects, type StripeStandingObjects } from "../stack-stripe";
import { readStripeTestKey } from "../stripe-test-key";

export const ROOT = (() => {
  let dir = import.meta.dirname;
  while (!existsSync(join(dir, "pnpm-workspace.yaml"))) dir = dirname(dir);
  return dir;
})();

/** Metadata key on every Stripe object the run creates; the value is the run's id. */
export const TAG = "shoko_e2e";
/** Start of every name and address the run creates. */
export const NAME_PREFIX = "shoko-e2e";
/** A leftover older than this belongs to a run that died; a younger one may be running. */
export const STALE_AFTER_SECONDS = 2 * 60 * 60;
/** fake-clock.mjs looks at the offset file this often (real milliseconds). */
const FAKE_CLOCK_POLL_MS = 20;

export const DAY = 86_400;
export const HOUR = 3_600;
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/** What `.stack.json` holds that the run needs (apps/mcp/scripts/stack.ts writes it). */
interface StackState {
  databaseUrl: string;
  urls: { web: string; worker: string };
  logs: string;
  env: Record<string, string>;
  seed?: SeedResult;
  stripe?: { account: string; clockFile: string };
}

/** The run was asked to stop (Ctrl-C). Not a failed check. */
export class Interrupted extends Error {
  constructor() {
    super("interrupted");
    this.name = "Interrupted";
  }
}

export class CheckFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckFailed";
  }
}

/** One fact about Shoko or Stripe after a step. Throws with both values when it is not so. */
export function check(what: string, ok: boolean, saw?: unknown): void {
  if (!ok) {
    throw new CheckFailed(saw === undefined ? what : `${what}; saw ${JSON.stringify(saw)}`);
  }
}

export function equal<T>(what: string, saw: T, expected: T): void {
  check(`${what}: expected ${JSON.stringify(expected)}`, saw === expected, saw);
}

export function near(what: string, saw: number, expected: number, tolerance: number): void {
  check(`${what}: expected ${expected} ± ${tolerance}`, Math.abs(saw - expected) <= tolerance, saw);
}

export interface Org {
  label: string;
  email: string;
  userId: string;
  organizationId: string;
  organizationName: string;
  customerId?: string;
}

export interface Delivery {
  id: string;
  type: string;
  customer: string | null;
  status: number;
  outcome: string;
}

const customerOf = (event: Stripe.Event): string | null => {
  const object = event.data.object as { customer?: string | { id: string } | null };
  return typeof object.customer === "string" ? object.customer : (object.customer?.id ?? null);
};

function stack(...args: string[]) {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", join(ROOT, "apps/mcp/scripts/stack.ts"), ...args],
    { cwd: join(ROOT, "apps/mcp"), stdio: ["ignore", "ignore", "inherit"], env: process.env },
  );
  if (result.status !== 0) throw new Error(`pnpm stack ${args.join(" ")} failed`);
}

export class Harness {
  readonly runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  readonly startedAt = Math.floor(Date.now() / 1000);
  readonly stripe: Stripe;
  readonly keySource: string;
  objects!: StripeStandingObjects;
  db!: Database;
  seed!: SeedResult;
  web!: string;
  private state!: StackState;
  private browser: Browser | null = null;
  /** Everything created in Stripe, for the end. */
  private readonly clocks = new Set<string>();
  private readonly customers = new Set<string>();
  private readonly delivered = new Set<string>();
  /** What was delivered and how the web app answered, in order. */
  readonly deliveries: Delivery[] = [];
  /** The delivered events themselves, in order. */
  readonly events: Stripe.Event[] = [];
  /** The clock every scenario with simulated time shares, so the apps have one time. */
  clockId: string | null = null;
  /** Set by Ctrl-C: every wait and every new step stops, then the run cleans up. */
  interrupted = false;

  /** Called wherever the run waits or starts something: stops it once interrupted. */
  stopIfInterrupted(): void {
    if (this.interrupted) throw new Interrupted();
  }

  constructor(readonly log: (line: string) => void) {
    const { key, source } = readStripeTestKey(process.env);
    this.keySource = source;
    this.stripe = createStripeClient(key);
  }

  // -------------------------------------------------------------------------
  // Start and stop
  // -------------------------------------------------------------------------

  /** Read-only: the standing objects exist and the key really is test mode. */
  async preflight(): Promise<void> {
    this.objects = await findStandingObjects(this.stripe);
    const balance = await this.stripe.balance.retrieve();
    check("the key is a test-mode key (Stripe says livemode: false)", balance.livemode === false);
  }

  /** A new stack with Stripe test mode; replaces whatever stack this worktree had. */
  startStack(): void {
    stack("down");
    stack("up", "--stripe");
    this.state = JSON.parse(readFileSync(join(ROOT, ".stack.json"), "utf8")) as StackState;
    check("the stack runs with Stripe test mode", Boolean(this.state.stripe && this.state.seed));
    check("the stack's database is local", isLocalUrl(this.state.databaseUrl));
    this.seed = this.state.seed!;
    this.web = this.state.urls.web;
    this.db = createDb({ url: this.state.databaseUrl, max: 3 });
    this.setAppTime(Date.now());
  }

  get stackStarted(): boolean {
    return Boolean(this.state);
  }

  async stopStack(): Promise<void> {
    await this.browser?.close().catch(() => {});
    this.browser = null;
    await this.db?.$client.end().catch(() => {});
    stack("down");
  }

  // -------------------------------------------------------------------------
  // Time: one Stripe test clock, and the apps' clock moved with it
  // -------------------------------------------------------------------------

  private offsetMs = 0;

  /** The time web and the worker believe it is, in milliseconds. */
  appNow(): number {
    return Date.now() + this.offsetMs;
  }

  /** Move the apps' clock (not Stripe's). */
  setAppTime(epochMs: number): void {
    this.offsetMs = Math.round(epochMs - Date.now());
    writeFileSync(this.state.stripe!.clockFile, String(this.offsetMs));
  }

  /** The apps pick a new offset up within one poll of fake-clock.mjs. */
  async appTimeSettled(): Promise<void> {
    await sleep(FAKE_CLOCK_POLL_MS * 3);
  }

  async createClock(): Promise<string> {
    this.stopIfInterrupted();
    const clock = await this.stripe.testHelpers.testClocks.create({
      frozen_time: Math.floor(Date.now() / 1000),
      name: `${NAME_PREFIX} ${this.runId}`,
    });
    check("the test clock is a test-mode object", clock.livemode === false);
    this.clocks.add(clock.id);
    this.clockId = clock.id;
    return clock.id;
  }

  async clockTime(): Promise<number> {
    return (await this.stripe.testHelpers.testClocks.retrieve(this.clockId!)).frozen_time;
  }

  /** Advance Stripe's clock and, once Stripe has finished, the apps' clock to the same time. */
  async advanceTo(seconds: number): Promise<void> {
    const target = Math.floor(seconds);
    await this.stripe.testHelpers.testClocks.advance(this.clockId!, { frozen_time: target });
    const deadline = Date.now() + 10 * 60_000;
    for (;;) {
      const clock = await this.stripe.testHelpers.testClocks.retrieve(this.clockId!);
      if (clock.status === "ready") break;
      if (clock.status === "internal_failure")
        throw new Error("Stripe could not advance the clock");
      if (Date.now() > deadline) throw new Error("the test clock did not finish advancing");
      this.stopIfInterrupted();
      await sleep(1000);
    }
    this.setAppTime(target * 1000);
    await this.appTimeSettled();
  }

  // -------------------------------------------------------------------------
  // Webhooks
  // -------------------------------------------------------------------------

  /** Events of the handled types for this run's customers, not yet delivered, oldest first. */
  async pendingEvents(): Promise<Stripe.Event[]> {
    const mine: Stripe.Event[] = [];
    const list = this.stripe.events.list({
      types: [...HANDLED_EVENT_TYPES],
      created: { gte: this.startedAt - 60 },
      limit: 100,
    });
    for await (const event of list) {
      const customer = customerOf(event);
      if (!customer || !this.customers.has(customer) || this.delivered.has(event.id)) continue;
      mine.push(event);
    }
    // The list is newest first. Events of one moment keep their order.
    return mine.reverse().sort((a, b) => a.created - b.created);
  }

  customerOf(event: Stripe.Event): string | null {
    return customerOf(event);
  }

  /** A `Stripe-Signature` header for `payload`, as Stripe makes it. */
  sign(payload: string, options: { secret?: string; timestamp?: number } = {}): string {
    return this.stripe.webhooks.generateTestHeaderString({
      payload,
      secret: options.secret ?? this.state.env.STRIPE_WEBHOOK_SECRET!,
      timestamp: options.timestamp ?? Math.floor(this.appNow() / 1000),
    });
  }

  /** Post one event to the web app as Stripe would, signed with the stack's secret. */
  async post(
    payload: string,
    options: { secret?: string; timestamp?: number; signature?: string | null } = {},
  ): Promise<{ status: number; outcome: string }> {
    const signature =
      options.signature !== undefined ? options.signature : this.sign(payload, options);
    const response = await fetch(`${this.web}/api/stripe/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(signature === null ? {} : { "stripe-signature": signature }),
      },
      body: payload,
    });
    const body = (await response.json().catch(() => ({}))) as { outcome?: string; error?: string };
    return { status: response.status, outcome: body.outcome ?? body.error ?? "" };
  }

  async deliver(event: Stripe.Event): Promise<Delivery> {
    this.stopIfInterrupted();
    const answer = await this.post(JSON.stringify(event));
    this.delivered.add(event.id);
    this.events.push(event);
    const delivery = { id: event.id, type: event.type, customer: customerOf(event), ...answer };
    this.deliveries.push(delivery);
    this.log(`    webhook ${event.type} ${event.id} -> ${answer.status} ${answer.outcome}`);
    return delivery;
  }

  /** Deliver what is pending. `newest-first` is the wrong order on purpose. */
  async pump(order: "oldest-first" | "newest-first" = "oldest-first"): Promise<Delivery[]> {
    const events = await this.pendingEvents();
    if (order === "newest-first") events.reverse();
    const out: Delivery[] = [];
    for (const event of events) out.push(await this.deliver(event));
    return out;
  }

  /**
   * Deliver events as they appear until `done()` holds. Stripe lists an event a moment after
   * the change that caused it, so this asks again instead of waiting a fixed time.
   */
  async pumpUntil(
    what: string,
    done: () => Promise<boolean>,
    options: { order?: "oldest-first" | "newest-first"; seconds?: number } = {},
  ): Promise<Delivery[]> {
    const deadline = Date.now() + (options.seconds ?? 120) * 1000;
    const out: Delivery[] = [];
    for (;;) {
      this.stopIfInterrupted();
      out.push(...(await this.pump(options.order)));
      if (await done()) return out;
      if (Date.now() > deadline) throw new CheckFailed(`timed out waiting for: ${what}`);
      await sleep(1500);
    }
  }

  // -------------------------------------------------------------------------
  // The worker's tick (Cloud Scheduler in production)
  // -------------------------------------------------------------------------

  async tick(): Promise<Record<string, unknown> & { usageReport: { failed: number } | null }> {
    this.stopIfInterrupted();
    const response = await fetch(`${this.state.urls.worker}/internal/tick`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.state.env.WORKER_SHARED_SECRET}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    check("the worker's tick answers 200", response.status === 200, response.status);
    return (await response.json()) as Record<string, unknown> & {
      usageReport: { failed: number } | null;
    };
  }

  // -------------------------------------------------------------------------
  // Accounts and organizations
  // -------------------------------------------------------------------------

  private async organizationOf(email: string, label: string): Promise<Org> {
    const [user] = await this.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email));
    check(`${email} exists`, Boolean(user));
    const [member] = await this.db
      .select({ organizationId: schema.members.organizationId, name: schema.organizations.name })
      .from(schema.members)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.members.organizationId))
      .where(eq(schema.members.userId, user!.id));
    check(`${email} has an organization`, Boolean(member));
    return {
      label,
      email,
      userId: user!.id,
      organizationId: member!.organizationId,
      organizationName: member!.name,
    };
  }

  /** One of the stack's seeded owners and the organization they own. */
  seeded(label: string, email: string): Promise<Org> {
    return this.organizationOf(email, label);
  }

  /** A new account through the product's sign-up, verified with the link it was emailed. */
  async signUp(label: string): Promise<Org> {
    const email = `${NAME_PREFIX}.${this.runId}.${label}@example.test`;
    const jar = new CookieJar();
    const signUp = await fetch(`${this.web}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: this.web },
      body: JSON.stringify({ name: `E2E ${label}`, email, password: SEED_PASSWORD }),
    });
    check(`sign-up of ${email} is accepted`, signUp.ok, signUp.status);
    jar.store(signUp);
    const link = await this.emailLink(email, /\/verify-email/);
    const verified = await fetch(link, { redirect: "manual", headers: { Cookie: jar.header() } });
    check(`the verification link of ${email} works`, verified.status < 400, verified.status);
    return this.organizationOf(email, label);
  }

  /** Emails the web app "sent" (they go to its log in a stack) to `address`, oldest first. */
  emails(address: string): Array<{ subject: string; text: string }> {
    const out: Array<{ subject: string; text: string }> = [];
    for (const line of readFileSync(join(this.state.logs, "web.log"), "utf8").split("\n")) {
      if (!line.includes("email (console fallback)")) continue;
      try {
        const message = JSON.parse(line.slice(line.indexOf("{"))) as {
          to: string;
          subject: string;
          text: string;
        };
        if (message.to.toLowerCase() === address.toLowerCase()) out.push(message);
      } catch {
        // Not a whole line yet.
      }
    }
    return out;
  }

  private async emailLink(address: string, pattern: RegExp): Promise<string> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const links = this.emails(address).flatMap((m) => m.text.match(/https?:\/\/\S+/g) ?? []);
      const link = links.filter((l) => pattern.test(l)).pop();
      if (link) return link;
      if (Date.now() > deadline) throw new CheckFailed(`no email with a link to ${address}`);
      await sleep(250);
    }
  }

  // -------------------------------------------------------------------------
  // Stripe objects the run owns
  // -------------------------------------------------------------------------

  /** Remember a customer the product created, and tag it so a later sweep finds it. */
  async adoptCustomer(customerId: string): Promise<void> {
    this.customers.add(customerId);
    const customer = await this.stripe.customers.update(customerId, {
      metadata: { [TAG]: this.runId },
    });
    check("the customer is a test-mode object", customer.livemode === false);
  }

  /**
   * The Stripe customer of an organization, made before Upgrade the way `startCheckout`
   * makes it, because only a customer created on a test clock follows it.
   */
  async createCustomer(org: Org, options: { onClock: boolean }): Promise<string> {
    this.stopIfInterrupted();
    const customer = await this.stripe.customers.create({
      name: `${NAME_PREFIX} ${org.label}`,
      email: org.email,
      metadata: { organization_id: org.organizationId, [TAG]: this.runId },
      ...(options.onClock ? { test_clock: this.clockId! } : {}),
    });
    check("the customer is a test-mode object", customer.livemode === false);
    this.customers.add(customer.id);
    org.customerId = customer.id;
    const S = schema.subscriptions;
    await this.db
      .insert(S)
      .values({ organizationId: org.organizationId, stripeCustomerId: customer.id })
      .onConflictDoUpdate({ target: S.organizationId, set: { stripeCustomerId: customer.id } });
    return customer.id;
  }

  async deleteCustomer(customerId: string): Promise<void> {
    await this.stripe.customers.del(customerId).catch((error: unknown) => {
      if ((error as { code?: string }).code !== "resource_missing") throw error;
    });
  }

  /**
   * Delete what this run created: test clocks (Stripe deletes their customers and cancels
   * their subscriptions with them), then customers that are on no clock.
   */
  owns(object: { id: string; metadata?: Stripe.Metadata | null }): boolean {
    return this.clocks.has(object.id) || object.metadata?.[TAG] === this.runId;
  }

  async deleteOwnObjects(): Promise<string[]> {
    const problems: string[] = [];
    for (const id of this.clocks) {
      await deleteClock(this.stripe, id).catch((e: unknown) =>
        problems.push(`${id}: ${String(e)}`),
      );
    }
    for (const id of this.customers) {
      await this.deleteCustomer(id).catch((e: unknown) => problems.push(`${id}: ${String(e)}`));
    }
    return problems;
  }

  // -------------------------------------------------------------------------
  // Shoko's state
  // -------------------------------------------------------------------------

  async subscription(org: Org) {
    const [row] = await this.db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.organizationId, org.organizationId));
    return row ?? null;
  }

  async libraries(org: Org) {
    const L = schema.libraries;
    return this.db
      .select({
        id: L.id,
        name: L.name,
        withheld: L.withheldForNonpaymentAt,
        deleting: L.deletionRequestedAt,
      })
      .from(L)
      .where(eq(L.organizationId, org.organizationId))
      .orderBy(L.createdAt, L.name);
  }

  /** A library row of a given size: billing reads sizes, and no source is synced here. */
  async addLibrary(
    org: Org,
    name: string,
    frequency: "daily" | "hourly" | "live",
    storedBytes: number,
    createdAt: Date,
  ): Promise<void> {
    await this.db.insert(schema.libraries).values({
      organizationId: org.organizationId,
      name,
      sourceType: "github",
      sourceConfig: { repo: "example/none" },
      syncFrequency: frequency,
      // Paused, so the tick never tries to sync a source that does not exist.
      status: "paused",
      storedBytes,
      documentCount: 1,
      embeddingProvider: "fake",
      embeddingModel: "fake-512",
      createdByUserId: org.userId,
      createdAt,
    });
  }

  // -------------------------------------------------------------------------
  // Browser
  // -------------------------------------------------------------------------

  private async launched(): Promise<Browser> {
    if (this.browser) return this.browser;
    const named = process.env.E2E_CHROMIUM;
    const found =
      named ??
      ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find((p) =>
        existsSync(p),
      );
    try {
      this.browser = await chromium.launch({
        headless: true,
        // Playwright would otherwise end the process on Ctrl-C, before the cleanup.
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        ...(found ? { executablePath: found } : {}),
      });
    } catch (error) {
      throw new Error(
        "No Chromium to drive Stripe Checkout with: set E2E_CHROMIUM to a Chromium or Chrome binary.",
        { cause: error },
      );
    }
    return this.browser;
  }

  /**
   * A browser signed in as the organization's owner. A new session every time: the apps'
   * clock moves by weeks between steps and an older session has expired by then.
   */
  async signedIn(org: Org): Promise<{ context: BrowserContext; page: Page }> {
    this.stopIfInterrupted();
    const signIn = await fetch(`${this.web}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: this.web },
      body: JSON.stringify({ email: org.email, password: SEED_PASSWORD }),
    });
    check(`${org.email} can sign in`, signIn.ok, signIn.status);
    const cookies = signIn.headers.getSetCookie().map((cookie) => {
      const pair = cookie.split(";")[0]!;
      const at = pair.indexOf("=");
      return { name: pair.slice(0, at), value: pair.slice(at + 1), url: this.web };
    });
    const context = await (await this.launched()).newContext();
    await context.addCookies(cookies);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    return { context, page };
  }

  /** Save what the browser shows, for the report of a failed step. */
  async screenshot(page: Page, name: string): Promise<string> {
    const dir = join(ROOT, ".stack", "stripe-e2e");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${name}.png`);
    await page.screenshot({ path, fullPage: true }).catch(() => {});
    return path;
  }
}

/** The text of the page's main area on one line. */
export async function mainText(page: Page): Promise<string> {
  return (await page.locator("main").innerText()).replace(/\s+/g, " ");
}

/**
 * Stripe's hosted Checkout: pay with a test card. The page is Stripe's and changes; this
 * fills the fields that are there.
 */
export async function payCheckout(page: Page, card = "4242424242424242"): Promise<void> {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  const number = page.locator("#cardNumber");
  // With several payment methods the card form is behind its own button.
  const cardChoice = page.locator(
    '[data-testid="card-accordion-item-button"], #payment-method-accordion-item-title-card',
  );
  await number.or(cardChoice.first()).first().waitFor({ state: "visible", timeout: 60_000 });
  if (!(await number.isVisible())) await cardChoice.first().click({ force: true });
  await number.waitFor({ state: "visible", timeout: 30_000 });
  await number.fill(card);
  await page.locator("#cardExpiry").fill("12 / 34");
  await page.locator("#cardCvc").fill("123");
  const optional: Array<[string, string]> = [
    ["#billingName", "Shoko E2E"],
    ["#billingPostalCode", "10001"],
  ];
  for (const [selector, value] of optional) {
    const field = page.locator(selector);
    if (await field.isVisible().catch(() => false)) await field.fill(value);
  }
  const country = page.locator("#billingCountry");
  if (await country.isVisible().catch(() => false)) {
    await country.selectOption("US").catch(() => {});
    const zip = page.locator("#billingPostalCode");
    if (await zip.isVisible().catch(() => false)) await zip.fill("10001");
  }
  // Saving the card with Link would ask for a phone number.
  const link = page.locator("#enableStripePass");
  if (await link.isChecked().catch(() => false)) await link.uncheck({ force: true });
  await page.locator('[data-testid="hosted-payment-submit-button"]').click();
}

// ---------------------------------------------------------------------------
// Leftovers
// ---------------------------------------------------------------------------

async function deleteClock(stripe: Stripe, id: string): Promise<void> {
  // A clock that is still advancing cannot be deleted.
  for (let i = 0; i < 120; i++) {
    try {
      const clock = await stripe.testHelpers.testClocks.retrieve(id);
      if (clock.status !== "advancing") break;
    } catch (error) {
      if ((error as { code?: string }).code === "resource_missing") return;
      throw error;
    }
    await sleep(1000);
  }
  await stripe.testHelpers.testClocks.del(id).catch((error: unknown) => {
    if ((error as { code?: string }).code !== "resource_missing") throw error;
  });
}

export interface Leftovers {
  clocks: Stripe.TestHelpers.TestClock[];
  customers: Stripe.Customer[];
}

/** Everything in the account that carries the run's marks, whichever run made it. */
export async function findLeftovers(stripe: Stripe): Promise<Leftovers> {
  const clocks: Stripe.TestHelpers.TestClock[] = [];
  for await (const clock of stripe.testHelpers.testClocks.list({ limit: 100 })) {
    if (clock.name?.startsWith(`${NAME_PREFIX} `)) clocks.push(clock);
  }
  const marked = (c: Stripe.Customer) =>
    Boolean(c.metadata?.[TAG]) || Boolean(c.email?.startsWith(`${NAME_PREFIX}.`));
  const customers: Stripe.Customer[] = [];
  // Customers on a test clock are listed only when the clock is named.
  for await (const customer of stripe.customers.list({ limit: 100 })) {
    if (marked(customer)) customers.push(customer);
  }
  for (const clock of clocks) {
    for await (const customer of stripe.customers.list({ test_clock: clock.id, limit: 100 })) {
      customers.push(customer);
    }
  }
  return { clocks, customers };
}

/**
 * Delete leftovers of runs that did not clean up (killed, power cut). With `olderThan`,
 * only those created before it, so a run that is going on elsewhere is left alone.
 */
export async function sweep(
  stripe: Stripe,
  options: { olderThanSeconds?: number } = {},
): Promise<{ clocks: number; customers: number }> {
  const before =
    options.olderThanSeconds === undefined
      ? Infinity
      : Math.floor(Date.now() / 1000) - options.olderThanSeconds;
  const left = await findLeftovers(stripe);
  let clocks = 0;
  let customers = 0;
  for (const clock of left.clocks) {
    if (clock.created >= before) continue;
    await deleteClock(stripe, clock.id);
    clocks++;
  }
  for (const customer of left.customers) {
    const clock =
      typeof customer.test_clock === "string" ? customer.test_clock : customer.test_clock?.id;
    if (clock) continue; // Goes with its clock.
    // A clock customer's `created` follows the clock; these are real-time customers.
    if (customer.created >= before) continue;
    await stripe.customers.del(customer.id).catch((error: unknown) => {
      if ((error as { code?: string }).code !== "resource_missing") throw error;
    });
    customers++;
  }
  return { clocks, customers };
}

/**
 * Counts of what a run must never change: the standing objects `pnpm stripe:setup` made, and
 * webhook endpoints (the run creates none).
 */
export async function standingInventory(stripe: Stripe): Promise<Record<string, number>> {
  const count = async (list: AsyncIterable<unknown>) => {
    let n = 0;
    for await (const _ of list) n++;
    return n;
  };
  return {
    products: await count(stripe.products.list({ limit: 100 })),
    prices: await count(stripe.prices.list({ limit: 100 })),
    meters: await count(stripe.billing.meters.list({ limit: 100 })),
    portalConfigurations: await count(stripe.billingPortal.configurations.list({ limit: 100 })),
    webhookEndpoints: await count(stripe.webhookEndpoints.list({ limit: 100 })),
  };
}
