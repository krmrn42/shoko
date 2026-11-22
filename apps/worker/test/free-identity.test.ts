/**
 * Third security review, F4: the per-person free budget was keyed by user id, so
 * plus-addresses, Gmail dots or deleting and re-creating the account gave fresh allowances,
 * and seven such accounts used up the global 200 MB a day including the reserve (the
 * reviewer's `n3-multi-account.mts`). Now it is keyed by the creator's address identity, a
 * fresh account cannot draw on the reserve, and running out logs one warning a day.
 */
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freeIdentityKey, freeOwnerOf, normalizeEmailIdentity } from "@shoko/billing";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { freeEmbedBudget } from "../src/free-budget";

let db: Database;
let close: () => Promise<void>;
let truncateAll: () => Promise<void>;
beforeAll(async () => {
  const t = await setupTestDatabase();
  db = t.db;
  close = t.close;
  truncateAll = t.truncateAll;
});
beforeEach(() => truncateAll());
afterAll(() => close());

const MB = 1_000_000;
const DAY = 24 * 60 * 60_000;
const NOON = Date.parse("2026-11-22T12:00:00.000Z");
const KEY = freeIdentityKey(Buffer.alloc(32, 7));

/** A person (user row) with an organization they created; returns its free owner. */
async function personWithOrg(email: string, ageMs = 2 * DAY) {
  const userId = randomUUID();
  const createdAt = new Date(NOON - ageMs);
  await db.insert(schema.users).values({
    id: userId,
    name: "P",
    email,
    emailVerified: true,
    createdAt,
    updatedAt: createdAt,
  });
  const orgId = randomUUID();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: "O", slug: `o-${orgId}`, createdAt });
  await db
    .insert(schema.organizationStates)
    .values({ organizationId: orgId, createdByUserId: userId });
  return { userId, orgId, owner: await freeOwnerOf(db, orgId, KEY) };
}

describe("address identity (F4)", () => {
  it("normalises case, +tags and Gmail dots, and nothing else", () => {
    expect(normalizeEmailIdentity(" Alice+Shoko@Example.COM ")).toBe("alice@example.com");
    expect(normalizeEmailIdentity("a.l.i.c.e+1@gmail.com")).toBe("alice@gmail.com");
    expect(normalizeEmailIdentity("ALICE@googlemail.com")).toBe("alice@gmail.com");
    // Dots matter outside Gmail; a leading + is part of the name.
    expect(normalizeEmailIdentity("a.lice@example.com")).toBe("a.lice@example.com");
    expect(normalizeEmailIdentity("+x@example.com")).toBe("+x@example.com");
  });

  it("gives one keyed hash per identity, never the address", async () => {
    const a = await personWithOrg("bob.smith+one@gmail.com");
    const b = await personWithOrg("BOBSMITH+two@googlemail.com");
    const c = await personWithOrg("bob.smith@example.com");
    expect(a.owner.key).toBe(b.owner.key);
    expect(c.owner.key).not.toBe(a.owner.key);
    expect(a.owner.key).toMatch(/^id:[A-Za-z0-9_-]{43}$/);
    expect(a.owner.key).not.toContain("bob");
    // Another key (another deployment) gives other hashes.
    expect((await freeOwnerOf(db, a.orgId, freeIdentityKey(Buffer.alloc(32, 8)))).key).not.toBe(
      a.owner.key,
    );
  });
});

describe("the free budget per identity (F4)", () => {
  it("the reviewer's multi-account drain: plus-addresses share 150 MB and the reserve stays", async () => {
    const take = freeEmbedBudget(db, { dailyBytes: 200 * MB }, () => NOON);
    const accounts = await Promise.all(
      Array.from({ length: 8 }, (_, i) => personWithOrg(`attacker+${i}@gmail.com`, 0)),
    );
    let first = 0;
    while ((await take(4 * MB, accounts[0]!.owner)).allowed) first += 4;
    expect(first).toBe(148);
    // Every other plus-address account is the same person: together they get only the 2 MB
    // left of that person's 150 MB (before the fix: 24 MB more, then the whole reserve).
    let others = 0;
    for (const a of accounts.slice(1)) {
      while ((await take(1 * MB, a.owner)).allowed) others += 1;
      expect(await take(1 * MB, a.owner)).toMatchObject({ allowed: false, reason: "person" });
    }
    expect(others).toBe(2);
    // An established newcomer still indexes.
    const honest = await personWithOrg("honest@example.org");
    expect((await take(1 * MB, honest.owner)).allowed).toBe(true);
  });

  it("deleting the account and signing up again does not reset the day", async () => {
    const take = freeEmbedBudget(db, { dailyBytes: 200 * MB }, () => NOON);
    const before = await personWithOrg("carol@example.net");
    expect((await take(150 * MB, before.owner)).allowed).toBe(true);
    await db.delete(schema.users).where(eq(schema.users.id, before.userId));
    const after = await personWithOrg("Carol+again@example.net", 0);
    expect(await take(1, after.owner)).toMatchObject({ allowed: false, reason: "person" });
  });

  it("accounts younger than 24 hours cannot draw on the reserve", async () => {
    // Scaled: shared 1000 with 100 reserved; 600 per person; reserve up to 50 a person.
    const scaled = {
      dailyBytes: 1000,
      personBytes: 600,
      reserveBytes: 100,
      reservePerPersonBytes: 50,
    };
    const take = freeEmbedBudget(db, scaled, () => NOON);
    const big = await personWithOrg("big@example.org");
    const other = await personWithOrg("other@example.org");
    expect((await take(600, big.owner)).allowed).toBe(true);
    expect((await take(300, other.owner)).allowed).toBe(true);
    // The unreserved 900 are gone. A fresh account is refused; a day-old one gets the reserve.
    const fresh = await personWithOrg("fresh@example.org", DAY - 60_000);
    expect(await take(10, fresh.owner)).toMatchObject({ allowed: false, reason: "global" });
    const aged = await personWithOrg("aged@example.org", DAY);
    expect((await take(10, aged.owner)).allowed).toBe(true);
  });

  it("warns once a day when the shared budget runs out", async () => {
    const warnings: string[] = [];
    const scaled = {
      dailyBytes: 1000,
      personBytes: 600,
      reserveBytes: 100,
      reservePerPersonBytes: 50,
      onExhausted: (day: string) => warnings.push(day),
    };
    const take = freeEmbedBudget(db, scaled, () => NOON);
    const a = await personWithOrg("a@example.org");
    const b = await personWithOrg("b@example.org");
    await take(600, a.owner);
    await take(300, b.owner);
    expect(warnings).toEqual([]);
    await take(60, b.owner);
    await take(60, b.owner);
    expect(warnings).toEqual(["2026-11-22"]);
    const { rows } = await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM counters WHERE key LIKE 'free-embed-exhausted-alert:%'`,
    );
    expect(rows[0]!.n).toBe(1);
  });
});
