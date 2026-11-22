/**
 * Second security review I-9 (JWKS half): how soon `@shoko/auth/verify` recognises a newly
 * minted signing key, whatever garbage tokens arrive meanwhile. Clock: only `Date` is faked
 * (timers stay real, so Postgres keeps working).
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { createTokenVerifier, UNKNOWN_KID_RELOAD_MS } from "../src/verify";

const ISSUER = "http://web.test";
const RESOURCE = "http://mcp.test/mcp";
const t = await setupTestDatabase();
afterAll(() => t.close());

let clock = 0;
const setClock = (ms: number) => {
  clock = ms;
  vi.setSystemTime(ms);
};
const advance = (ms: number) => setClock(clock + ms);

beforeEach(async () => {
  await t.db.delete(schema.jwkss);
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(Date.UTC(2026, 10, 22, 12, 0, 0));
  reads = 0;
  hold = null;
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * The database the verifier sees: counts key reads, and can hold the result of the next
 * read (the query runs at once, so its snapshot is taken then) until released.
 */
let reads = 0;
let hold: { release: () => void; executed: Promise<unknown> } | null = null;
let armed: Promise<void> | null = null;
const db = new Proxy(t.db, {
  get(target, prop, receiver) {
    if (prop !== "select") return Reflect.get(target, prop, receiver) as unknown;
    return () => ({
      from(table: typeof schema.jwkss) {
        reads++;
        const rows = Promise.resolve(target.select().from(table));
        const gate = armed;
        armed = null;
        if (!gate) return rows;
        hold!.executed = rows;
        return rows.then(async (r) => {
          await gate;
          return r;
        });
      },
    });
  },
}) as Database;
function holdNextRead() {
  let release!: () => void;
  armed = new Promise<void>((resolve) => (release = resolve));
  hold = { release, executed: Promise.resolve() };
  return hold;
}

interface Key {
  kid: string;
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}
let counter = 0;
async function newKey(): Promise<Key> {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", {
    crv: "Ed25519",
    extractable: true,
  });
  return { kid: `k${++counter}`, publicKey, privateKey };
}
async function insertKey(key: Key) {
  await t.db.insert(schema.jwkss).values({
    id: key.kid,
    publicKey: JSON.stringify(await exportJWK(key.publicKey)),
    privateKey: "unused",
    createdAt: new Date(clock),
    alg: "EdDSA",
    crv: "Ed25519",
  });
}
async function token(key: Key) {
  const now = Math.floor(clock / 1000);
  return new SignJWT({ azp: "client", scope: "libraries:read" })
    .setProtectedHeader({ alg: "EdDSA", kid: key.kid })
    .setIssuer(ISSUER)
    .setAudience(RESOURCE)
    .setSubject("user")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key.privateKey);
}
const verifier = (keyCacheMs = 60_000) =>
  createTokenVerifier({
    db,
    issuer: ISSUER,
    resource: RESOURCE,
    apiKeyPepper: "p".repeat(32),
    keyCacheMs,
  });
const verifies = async (v: ReturnType<typeof verifier>, key: Key) =>
  (await v.inspectAccessToken(await token(key))) !== null;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("signing key reloads (I-9)", () => {
  it("a flood of unknown kids cannot delay a newly minted key past the bound", async () => {
    const k1 = await newKey();
    await insertKey(k1);
    const v = verifier();
    expect(await verifies(v, k1)).toBe(true);
    const garbage = await newKey(); // well-formed tokens signed by a key Shoko never had

    let k2: Key | undefined;
    let insertedAt = 0;
    let recognisedAt: number | undefined;
    const start = clock;
    // 2 minutes of unknown-kid tokens every 50 ms; the new key appears 37.3 s in, just
    // after a garbage-triggered read.
    while (clock - start < 120_000) {
      advance(50);
      expect(await verifies(v, { ...garbage, kid: `junk-${clock}` })).toBe(false);
      expect(await verifies(v, garbage)).toBe(false);
      if (!k2 && clock - start >= 37_300) {
        k2 = await newKey();
        await insertKey(k2);
        insertedAt = clock;
        advance(1);
      }
      if (k2 && recognisedAt === undefined && (await verifies(v, k2))) recognisedAt = clock;
      if (k2 && recognisedAt !== undefined) expect(await verifies(v, k2)).toBe(true);
      expect(await verifies(v, k1)).toBe(true);
    }
    expect(recognisedAt).toBeDefined();
    expect(recognisedAt! - insertedAt).toBeLessThanOrEqual(UNKNOWN_KID_RELOAD_MS + 51);
    // 2 minutes of garbage cost about one read per 10 s, not one per token (4,800 tokens).
    expect(reads).toBeLessThanOrEqual(120_000 / UNKNOWN_KID_RELOAD_MS + 3);
  });

  it("a slow read that finishes last does not make a recognised key unknown again", async () => {
    const k1 = await newKey();
    await insertKey(k1);
    const v = verifier();
    expect(await verifies(v, k1)).toBe(true);

    // Tokens are signed up front, so each verification below starts its key read at once.
    const k1Token = await token(k1);
    const k2 = await newKey();
    const k2Token = await token(k2);
    const junkToken = await token(await newKey());
    const check = async (tok: string) => (await v.inspectAccessToken(tok)) !== null;

    // The keys are due for their scheduled read; that read is slow (a busy database).
    advance(61_000);
    const slow = holdNextRead();
    const a = check(k1Token);
    await slow.executed; // its snapshot is taken: it does not contain k2
    advance(1);
    await insertKey(k2);
    const insertedAt = clock;

    // Meanwhile: a token signed with the new key, and a flood of unknown kids.
    const results: Array<{ at: number; ok: Promise<boolean> }> = [];
    advance(1_000);
    results.push({ at: clock, ok: check(k2Token) });
    advance(500);
    const junk = check(junkToken);
    await Promise.race([Promise.all([...results.map((r) => r.ok), junk]), sleep(500)]);
    slow.release();
    expect(await a).toBe(true);
    expect(await junk).toBe(false);

    for (const step of [500, 2_000, 6_000, 1_000, 5_000]) {
      advance(step);
      results.push({ at: clock, ok: check(k2Token) });
      await results.at(-1)!.ok;
    }
    const outcomes = await Promise.all(
      results.map(async (r) => ({ at: r.at - insertedAt, ok: await r.ok })),
    );
    // Once the new key has verified a token, it keeps verifying them.
    const first = outcomes.findIndex((o) => o.ok);
    expect(first, JSON.stringify(outcomes)).toBeGreaterThanOrEqual(0);
    expect(
      outcomes.slice(first).every((o) => o.ok),
      JSON.stringify(outcomes),
    ).toBe(true);
    // And it is recognised within the bound after it was minted.
    for (const o of outcomes) {
      if (o.at >= UNKNOWN_KID_RELOAD_MS) expect(o.ok, JSON.stringify(outcomes)).toBe(true);
    }
  });

  it("re-reads the keys every minute, so a deleted key stops verifying within a minute", async () => {
    const k1 = await newKey();
    await insertKey(k1);
    const v = createTokenVerifier({
      db,
      issuer: ISSUER,
      resource: RESOURCE,
      apiKeyPepper: "p".repeat(32),
    });
    expect(await verifies(v, k1)).toBe(true);
    await t.db.delete(schema.jwkss);
    advance(30_000);
    expect(await verifies(v, k1)).toBe(true);
    advance(30_001);
    expect(await verifies(v, k1)).toBe(false);
  });
});
