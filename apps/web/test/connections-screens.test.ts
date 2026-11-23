/**
 * D25, issue #29: what the connection screens rely on, against a real database and Better
 * Auth, with the fake OAuth provider. The picker's names (a tag is only ever the
 * resource's own, a hint a person can read, names that differ only invisibly), the
 * connections list (removed ones with kept libraries, typed confirmation), the repair
 * paths (where a reconnect ends, the plan's limit, another client), the libraries list and
 * "Sync now" on a library whose connection stopped.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { parseConfig } from "@shoko/config";
import { nameKey, tagAtEnd } from "@shoko/config/names";
import {
  connectionRemovedMessage,
  isOneLine,
  connectionStoppedMessage,
  connectionSuspendedMessage,
  fakeProvider,
  reconnectMessage,
  sha256Hex,
} from "@shoko/connectors";
import { FakeOAuthProvider, type FakeAccount } from "@shoko/connectors/testing";
import { schema } from "@shoko/db";
import {
  completeConnection,
  connectionChoices,
  connectionPickerTarget,
  connectionRepairedTarget,
  createConnectionLibraries,
  repairedText,
  finishConnection,
  startConnection,
} from "../lib/connections/flow";
import {
  listSourceConnections,
  removeConnection,
  repairedConnection,
} from "../lib/connections/manage";
import type { DashboardContext } from "../lib/dashboard/context";
import {
  createLibrary,
  getLibrary,
  listLibraries,
  STOPPED_FOR_MEMBERS,
  syncNow,
  updateLibrary,
} from "../lib/dashboard/libraries";
import { setupDashboardTest } from "./helpers";

const h = await setupDashboardTest();
afterAll(() => h.t.close());

const ISSUER = "http://localhost:4010";
const CLIENT = { id: "shoko-dev", secret: "fake-client-secret-0001" };
const OTHER = { id: "shoko-next", secret: "another-client-secret-01" };
const CALLBACK = "http://web.test/api/connections/fake/callback";

const config = parseConfig({
  DATABASE_URL: "postgres://unused/unused",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0001",
  WORKER_SHARED_SECRET: "test-worker-secret-0001",
  WEB_PUBLIC_URL: "http://web.test",
  MCP_PUBLIC_URL: "http://localhost:3998",
  TOKEN_ENCRYPTION_KEY: h.config.tokenEncryption!.key.toString("base64"),
  FAKE_OAUTH_URL: ISSUER,
  FAKE_OAUTH_CLIENT_ID: CLIENT.id,
  FAKE_OAUTH_CLIENT_SECRET: CLIENT.secret,
});

type Space = FakeAccount["spaces"][number];
const space = (id: string, name: string, parent?: string): Space => ({
  id,
  name,
  ...(parent ? { parent } : {}),
  documents: [],
});
const account = (id: string, name: string, spaces: Space[]): FakeAccount => ({
  id,
  name,
  login: `${id}@example.test`,
  spaces,
});

const ACME = account("acct-acme", "Acme", [
  space("sp-eng", "Engineering"),
  space("sp-ops", "Operations"),
  space("sp-hr", "People"),
]);

function providerWith(accounts: FakeAccount[]) {
  return new FakeOAuthProvider({
    issuer: ISSUER,
    clients: [
      { ...CLIENT, redirectUris: [CALLBACK] },
      { ...OTHER, redirectUris: [CALLBACK] },
    ],
    accounts,
  });
}

async function person(name: string) {
  const p = await h.signUp(name);
  const session = await h.auth.api.getSession({ headers: p.headers });
  return { ...p, sessionId: session!.session.id };
}
type Person = Awaited<ReturnType<typeof person>>;

function ctxOf(
  p: Person,
  fake: FakeOAuthProvider,
  organizationId = p.organizationId,
): DashboardContext {
  return {
    ...h.ctxFor(p, organizationId),
    config,
    actor: { userId: p.userId, organizationId, sessionId: p.sessionId },
    providerHttp: { fetch: fake.fetch, sleep: async () => undefined },
  };
}

/** Start, allow at the provider, come back: the flow id and what the callback says. */
async function authorize(
  ctx: DashboardContext,
  fake: FakeOAuthProvider,
  options: { accountId?: string; connectionId?: string } = {},
) {
  const url = await startConnection(ctx, "fake", { connectionId: options.connectionId });
  const back = await fake.approve(url, { accountId: options.accountId });
  return finishConnection(ctx, "fake", {
    code: back.searchParams.get("code")!,
    state: back.searchParams.get("state")!,
    iss: back.searchParams.get("iss"),
  });
}
const connect = async (...args: Parameters<typeof authorize>) => (await authorize(...args)).flowId;

/** The paid plan: no limit on the number of libraries. */
const makePaid = (organizationId: string) =>
  h.db.insert(schema.subscriptions).values({
    organizationId,
    plan: "paid",
    stripeCustomerId: `cus_${organizationId.slice(0, 8)}`,
    stripeSubscriptionId: `sub_${organizationId.slice(0, 8)}`,
  });

const C = schema.connections;
const L = schema.libraries;
const connectionOf = async (organizationId: string) =>
  (await h.db.select().from(C).where(eq(C.organizationId, organizationId)))[0]!;
const namesOf = async (ctx: DashboardContext, flowId: string) =>
  Object.fromEntries(
    (await connectionChoices(ctx, flowId))!.resources.map((r) => [r.id, r.library]),
  );
const tagOf = (name: string) => /\[([^[\]]*)\]$/.exec(name)?.[1] ?? null;
const code = (id: string) => sha256Hex(id).slice(0, 8);

beforeEach(() => {
  for (const job of Object.values(h.jobs)) job.mockClear();
  return h.t.truncateAll();
});

describe("a name's tag is only ever the resource's own (reviewer L6, PR #54)", () => {
  const UUID = "3f6c0d5e-8a53-4c1b-9d0e-5b7a1c2d3e4f";

  it("a resource named like another's tagged name cannot carry the other's id", async () => {
    // The reviewer's proof: the forger's space is listed first.
    const fake = providerWith([
      account("acct-y", "Northwind", [
        space("sp-forge", "Meeting notes [sp-1]"),
        space("sp-1", "Meeting notes"),
        space(UUID, "Meeting notes"),
        space("SP-1", "meeting NOTES"),
        // The format PR #54 used: no tag there any more, so nothing to forge.
        space("sp-old", "Meeting notes (sp-1)"),
        // Forging the code of a resource whose id is long, and an innocent bracket.
        space("sp-forge-2", `Meeting notes [${code(UUID)}]`),
        space("sp-q3", "Roadmap [Q3]"),
      ]),
    ]);
    const alice = await person("Alice");
    await makePaid(alice.organizationId);
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    const names = await namesOf(ctx, flowId);

    // The genuine resources carry their own id; the forgers carry theirs after the text
    // they brought.
    // "sp-1" and "SP-1" read the same, so neither id is a tag: both take their code.
    expect(names["sp-1"]).toBe(`Northwind/Meeting notes [${code("sp-1")}]`);
    expect(names["SP-1"]).toBe(`Northwind/meeting NOTES [${code("SP-1")}]`);
    expect(names["sp-forge"]).toBe("Northwind/Meeting notes [sp-1] [sp-forge]");
    expect(names[UUID]).toBe(`Northwind/Meeting notes [${code(UUID)}]`);
    expect(names["sp-forge-2"]).toBe(`Northwind/Meeting notes [${code(UUID)}] [sp-forge-2]`);
    expect(names["sp-old"]).toBe("Northwind/Meeting notes (sp-1)");
    // A name that merely ends in brackets gets its tag too: the rule has no exceptions.
    expect(names["sp-q3"]).toBe("Northwind/Roadmap [Q3] [sp-q3]");
    // The property, for every row: the tag is one of the resource's own.
    const ids = Object.keys(names);
    for (const id of ids) {
      const own = [id, code(id)];
      const tag = tagOf(names[id]!);
      if (tag !== null) expect(own, `${id}: ${names[id]}`).toContain(tag);
      for (const other of ids.filter((o) => o !== id && o.toLowerCase() !== id.toLowerCase())) {
        expect(tag, `${id} carries ${other}`).not.toBe(other);
        expect(tag, `${id} carries the code of ${other}`).not.toBe(code(other));
      }
    }
    expect(new Set(Object.values(names).map((n) => n.toLowerCase())).size).toBe(ids.length);

    // All of them can be added together, and keep those names.
    const created = await createConnectionLibraries(ctx, { flowId, resourceIds: ids });
    expect(created.map((c) => c.name).sort()).toEqual(Object.values(names).sort());
    expect(await namesOf(ctx, flowId)).toEqual(names);
  });

  it("holds whatever the order of the listing, and when the forger is added first", async () => {
    for (const forgerFirst of [true, false]) {
      await h.t.truncateAll();
      const spaces = [space("sp-forge", "Meeting notes [sp-1]"), space("sp-1", "Meeting notes")];
      const fake = providerWith([
        account("acct-y", "Northwind", forgerFirst ? spaces : spaces.reverse()),
      ]);
      const alice = await person("Alice");
      const ctx = ctxOf(alice, fake);
      const flowId = await connect(ctx, fake);
      const names = await namesOf(ctx, flowId);
      expect(names, String(forgerFirst)).toEqual({
        "sp-forge": "Northwind/Meeting notes [sp-1] [sp-forge]",
        // Alone under its name, so it needs no tag.
        "sp-1": "Northwind/Meeting notes",
      });
      await createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-forge"] });
      const [added] = await createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-1"] });
      expect(added!.name).toBe("Northwind/Meeting notes");
    }
  });

  it("a hint is not believed when it reads as another resource's id, and cannot close the tag early", async () => {
    const fake = providerWith([
      account("acct-y", "Northwind", [
        space("sp-forge", "Meeting notes", "sp-1"), // its hint will be "in sp-1"
        space("sp-1", "Meeting notes"),
        space("sp-x", "Plans", "A] [sp-1"),
        space("sp-y", "Plans"),
      ]),
    ]);
    // The fake provider prefixes "in "; a provider that passed the parent through as it is:
    const raw = fakeProvider({ baseUrl: ISSUER, clientId: CLIENT.id, clientSecret: CLIENT.secret });
    const alice = await person("Alice");
    const ctx: DashboardContext = {
      ...ctxOf(alice, fake),
      connectionProviders: new Map([
        [
          "fake",
          {
            ...raw,
            resources: async (token, http) =>
              (await raw.resources(token, http)).map((r) => ({
                ...r,
                ...(r.hint ? { hint: r.hint.replace(/^in /, "") } : {}),
              })),
          },
        ],
      ]),
    };
    const names = await namesOf(ctx, await connect(ctx, fake));
    expect(names).toEqual({
      // Its hint is exactly another listed resource's id: not used, its own id is.
      "sp-forge": "Northwind/Meeting notes [sp-forge]",
      "sp-1": "Northwind/Meeting notes [sp-1]",
      // Brackets inside a hint are taken out, so the tag closes where Shoko closes it.
      "sp-x": "Northwind/Plans [A sp-1]",
      "sp-y": "Northwind/Plans [sp-y]",
    });
  });
});

describe("a tag a person can understand", () => {
  it("says what the provider says tells two apart, and falls back to the id when that does not", async () => {
    const fake = providerWith([
      account("acct-w", "Westwind", [
        space("sp-n1", "Meeting notes", "Engineering"),
        space("sp-n2", "Meeting notes", "Sales"),
        // The same parent twice: the hint tells nothing, the ids do.
        space("sp-r1", "Roadmap", "Product"),
        space("sp-r2", "Roadmap", "product"),
        // One with a parent, one without.
        space("sp-b1", "Budget", "Finance"),
        space("sp-b2", "Budget"),
        // No collision: no tag, whatever the parent.
        space("sp-solo", "Handbook", "Company"),
      ]),
    ]);
    const alice = await person("Alice");
    await makePaid(alice.organizationId);
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    const names = await namesOf(ctx, flowId);
    expect(names).toEqual({
      "sp-n1": "Westwind/Meeting notes [in Engineering]",
      "sp-n2": "Westwind/Meeting notes [in Sales]",
      "sp-r1": "Westwind/Roadmap [sp-r1]",
      "sp-r2": "Westwind/Roadmap [sp-r2]",
      "sp-b1": "Westwind/Budget [in Finance]",
      "sp-b2": "Westwind/Budget [sp-b2]",
      "sp-solo": "Westwind/Handbook",
    });
    // Stable when added one at a time, in either order.
    for (const id of ["sp-n2", "sp-b2", "sp-n1", "sp-r2"]) {
      const [created] = await createConnectionLibraries(ctx, { flowId, resourceIds: [id] });
      expect(created!.name).toBe(names[id]);
      expect(await namesOf(ctx, flowId)).toEqual(names);
    }
  });

  it("two long names that differ at the end can be added in both orders", async () => {
    const COMMON =
      "Platform engineering handbook and operating procedures for the whole company, edition twenty twenty six, ";
    for (const order of [
      ["sp-a", "sp-b"],
      ["sp-b", "sp-a"],
    ]) {
      await h.t.truncateAll();
      const fake = providerWith([
        account("acct-l", "Northwind Trading Company International Holdings", [
          space("sp-a", `${COMMON}volume A`),
          space("sp-b", `${COMMON}volume B`),
        ]),
      ]);
      const alice = await person("Alice");
      const ctx = ctxOf(alice, fake);
      const flowId = await connect(ctx, fake);
      const names = await namesOf(ctx, flowId);
      // The account's name in full, then the space's name with one mark where it gave way
      // to the 140-character cap: nothing between the two parts is lost.
      expect(names["sp-a"]!.length).toBeGreaterThan(130);
      expect(names["sp-a"]!.length).toBeLessThanOrEqual(140);
      expect(names["sp-a"]).toMatch(
        /^Northwind Trading Company International Holdings\/Platform engineering handbook [^…]+…[^…]+ twenty twenty six, volume A$/,
      );
      expect(names["sp-b"]).toBe(names["sp-a"]!.replace(/A$/, "B"));
      // The screen gets the whole name too, to show and to say (review of PR #58, J1).
      const rows = (await connectionChoices(ctx, flowId))!.resources;
      expect(rows.map((r) => r.full === r.library)).toEqual([false, false]);
      expect(rows.map((r) => r.full)).toEqual([
        `Northwind Trading Company International Holdings/${COMMON}volume A`,
        `Northwind Trading Company International Holdings/${COMMON}volume B`,
      ]);
      for (const id of order) {
        const [created] = await createConnectionLibraries(ctx, { flowId, resourceIds: [id] });
        expect(created!.name, order.join()).toBe(names[id]);
      }
    }
  });

  // Review of PR #58 (J1): no shortening mark is put into a name that fits. The account's
  // part is the account's name as the connection has it.
  it("a name that fits the cap is the provider's in full, and the screen's name is the same", async () => {
    const LONG = "Westwind Trading Company International Holdings";
    const fake = providerWith([account("acct-long", LONG, [space("sp-eng", "Engineering")])]);
    const alice = await person("Alice");
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    expect((await connectionChoices(ctx, flowId))!.resources).toEqual([
      {
        id: "sp-eng",
        name: "Engineering",
        library: `${LONG}/Engineering`,
        full: `${LONG}/Engineering`,
        added: false,
      },
    ]);
    const [created] = await createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-eng"] });
    expect(created!.name).toBe(`${LONG}/Engineering`);
    // Added: the row shows the name the library has, whatever it was renamed to.
    await updateLibrary(ctx, created!.id, { name: "Eng" });
    expect((await connectionChoices(ctx, flowId))!.resources[0]).toMatchObject({
      library: "Eng",
      full: "Eng",
      added: true,
    });
  });
});

// Review of PR #58, second round: the class, not the characters. Whatever way a name is
// written so that it reads as "… [victim's id]", the victim keeps its own tag and nobody
// else's name ends in it.
describe("no way of writing a name makes it carry another resource's tag", () => {
  const VICTIM = "sp-5";
  /** Ways of writing "Meeting notes [sp-5]" that read the same, or nearly. */
  const WRITINGS: Array<[string, string]> = [
    ["plain", "Meeting notes [sp-5]"],
    ["upper case", "MEETING NOTES [SP-5]"],
    ["full-width brackets", "Meeting notes ［sp-5］"],
    ["presentation-form brackets", "Meeting notes ﹇sp-5﹈"],
    ["mixed brackets", "Meeting notes [sp-5］"],
    ["full-width letters", "Meeting notes [ｓｐ-5]"],
    ["emoji selector after the tag", "Meeting notes [sp-5]️"],
    ["text selector after the tag", "Meeting notes [sp-5]︀"],
    ["selector inside the tag", "Meeting notes [sp-5️]"],
    ["combining grapheme joiner", "Meeting notes [sp-5]͏"],
    ["Mongolian selector", "Meeting notes [sp-5]᠋"],
    ["zero-width space after", "Meeting notes [sp-5]​"],
    ["zero-width joiner after", "Meeting notes [sp-5]‍"],
    ["zero-width non-joiner inside", "Meeting notes [sp‌-5]"],
    ["word joiner and soft hyphen", "Meeting⁠ notes [sp-­5]"],
    ["byte order mark", "Meeting notes [sp-5]﻿"],
    ["tag character after", "Meeting notes [sp-5]\u{E007F}"],
    ["selector supplement", "Meeting notes [sp-5]\u{E0100}"],
    ["Hangul filler after", "Meeting notes [sp-5]ㅤ"],
    ["direction mark after", "Meeting notes [sp-5]‏"],
    ["trailing spaces", "Meeting notes [sp-5]   "],
    ["no-break and ideographic spaces", "Meeting notes　[sp-5] "],
    ["line break before the tag", "Meeting notes\n[sp-5]"],
    ["spaces inside the tag", "Meeting notes [ sp-5 ]"],
    ["several at once", "Ｍeeting notes ［SP-5］️͏​ "],
  ];

  for (const forger of ["sp-0", "sp-9"]) {
    for (const reversed of [false, true]) {
      it(`the forger's id sorts ${forger < VICTIM ? "before" : "after"} the victim's, listing ${reversed ? "reversed" : "as given"}`, async () => {
        const alice = await person("Alice");
        await makePaid(alice.organizationId);
        for (const [how, written] of WRITINGS) {
          await h.db.delete(schema.connectionFlows);
          await h.db.delete(L);
          await h.db.delete(C);
          // One person authorizes 25 times here; the limit on starts is not the subject.
          await h.db.delete(schema.counters);
          const spaces = [
            space(forger, written),
            space(VICTIM, "Meeting notes"),
            space("sp-7", "Meeting notes"),
          ];
          const fake = providerWith([
            account("acct-y", "Northwind", reversed ? spaces.reverse() : spaces),
          ]);
          const ctx = ctxOf(alice, fake);
          const flowId = await connect(ctx, fake);
          const names = await namesOf(ctx, flowId);
          // The real resources keep their own tags.
          expect(names[VICTIM], how).toBe("Northwind/Meeting notes [sp-5]");
          expect(names["sp-7"], how).toBe("Northwind/Meeting notes [sp-7]");
          // The forger's name ends in its own, in the form names are compared in, and no
          // name ends in a tag that is another resource's id or code.
          expect(tagAtEnd(names[forger]!), how).toBe(forger);
          for (const id of Object.keys(names)) {
            const tag = tagAtEnd(names[id]!);
            for (const other of Object.keys(names).filter((o) => o !== id)) {
              expect(tag, `${how}: ${id} carries ${other}`).not.toBe(other);
              expect(tag, `${how}: ${id} carries the code of ${other}`).not.toBe(code(other));
            }
            // Nothing invisible is stored or shown.
            expect(isOneLine(names[id]!), `${how}: ${JSON.stringify(names[id])}`).toBe(true);
            expect(names[id]).not.toMatch(/\p{Default_Ignorable_Code_Point}/u);
          }
          expect(new Set(Object.values(names).map(nameKey)).size, how).toBe(3);
          // All three can be added, together, under those names.
          const created = await createConnectionLibraries(ctx, {
            flowId,
            resourceIds: Object.keys(names),
          });
          expect(created.map((c) => c.name).sort(), how).toEqual(Object.values(names).sort());
        }
      });
    }
  }

  it("the same writings, typed as a library's name, are refused or are the same name", async () => {
    const alice = await person("Alice");
    await makePaid(alice.organizationId);
    const ctx = ctxOf(alice, providerWith([ACME]));
    const make = (name: string) =>
      createLibrary(ctx, { sourceType: "notion", values: {}, credential: "ntn_test", name });
    await make("Meeting notes [sp-5]");
    const other = await make("Other");
    // "[ sp-5 ]" is left out: its spaces are visible, so typed by a person it is another
    // name (from a provider it still ends in that tag, and gets the resource's own).
    for (const [how, written] of WRITINGS.slice(1).filter(([w]) => w !== "spaces inside the tag")) {
      const outcome = await updateLibrary(ctx, other.id, { name: written }).then(
        () => "renamed",
        (e: { fieldErrors?: { name?: string } }) => e.fieldErrors?.name ?? "another error",
      );
      // Either it holds a character a name may not hold, or it is the existing name.
      expect(outcome, how).toMatch(
        /^Use one line of visible characters\.|^A library with that name exists\.$/,
      );
    }
    expect((await h.db.select().from(L)).map((l) => l.name).sort()).toEqual([
      "Meeting notes [sp-5]",
      "Other",
    ]);
  });
});

// Review of PR #58 (R1): what counts as a tag is decided on the form names are compared in.
describe("full-width brackets are brackets", () => {
  for (const reversed of [false, true]) {
    it(`a name ending in ［…］ gets its own tag after it (listing ${reversed ? "reversed" : "as given"})`, async () => {
      const spaces = [
        space("sp-forge", "Meeting notes \uFF3Bsp-1\uFF3D"),
        space("sp-1", "Meeting notes"),
        space("sp-2", "Meeting notes"),
        space("sp-h", "Plans", "A\uFF3D \uFF3Bsp-2"),
        space("sp-i", "Plans"),
      ];
      const fake = providerWith([
        account("acct-y", "Northwind", reversed ? spaces.reverse() : spaces),
      ]);
      const alice = await person("Alice");
      await makePaid(alice.organizationId);
      const ctx = ctxOf(alice, fake);
      const flowId = await connect(ctx, fake);
      const names = await namesOf(ctx, flowId);
      expect(names).toEqual({
        "sp-forge": "Northwind/Meeting notes \uFF3Bsp-1\uFF3D [sp-forge]",
        "sp-1": "Northwind/Meeting notes [sp-1]",
        "sp-2": "Northwind/Meeting notes [sp-2]",
        // The hint's brackets, of either width, are taken out.
        "sp-h": "Northwind/Plans [in A sp-2]",
        "sp-i": "Northwind/Plans [sp-i]",
      });
      const created = await createConnectionLibraries(ctx, {
        flowId,
        resourceIds: Object.keys(names),
      });
      expect(created.map((c) => c.name).sort()).toEqual(Object.values(names).sort());
    });
  }
});

describe("names that differ only in what nobody sees", () => {
  const PERSIAN = "می‌خواهم";

  it("are the same name in the picker: both rows get a tag", async () => {
    const fake = providerWith([
      account("acct-i", "Acme", [
        space("sp-1", PERSIAN),
        space("sp-2", PERSIAN.replace("‌", "")),
        space("sp-3", "Notes"),
        space("sp-4", "Ｎotes"), // a full-width N
        space("sp-5", "Heart ❤️"),
        space("sp-6", "Heart ❤"),
      ]),
    ]);
    const alice = await person("Alice");
    await makePaid(alice.organizationId);
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    const names = await namesOf(ctx, flowId);
    for (const id of Object.keys(names)) expect(names[id], id).toMatch(new RegExp(` \\[${id}\\]$`));
    const created = await createConnectionLibraries(ctx, {
      flowId,
      resourceIds: Object.keys(names),
    });
    expect(created).toHaveLength(6);
  });

  it("are refused as taken when typed: on rename and on a form", async () => {
    const alice = await person("Alice");
    await makePaid(alice.organizationId);
    const ctx = ctxOf(alice, providerWith([ACME]));
    const make = (name: string) =>
      createLibrary(ctx, { sourceType: "notion", values: {}, credential: "ntn_test", name });
    await make(PERSIAN);
    const second = await make("Team notes");
    const third = await make("Other");
    const taken = { fieldErrors: { name: "A library with that name exists." } };
    for (const name of [
      PERSIAN.replace("\u200C", ""), // without the non-joiner
      "team NOTES",
      "\uFF34eam notes", // a full-width T
      "Team  notes",
    ]) {
      await expect(updateLibrary(ctx, third.id, { name }), name).rejects.toMatchObject(taken);
      await expect(make(name), name).rejects.toMatchObject({
        fieldErrors: { name: expect.stringMatching(/exists|taken|already/i) },
      });
    }
    expect(await h.db.select().from(L)).toHaveLength(3);
    // Its own name, written another way, is not "taken": a library can change its case.
    await updateLibrary(ctx, second.id, { name: "TEAM notes" });
    await updateLibrary(ctx, second.id, { name: "TEAM notes" });
    expect((await h.db.select().from(L).where(eq(L.id, second.id)))[0]!.name).toBe("TEAM notes");
  });

  it("a refused name says which character, and where it is", async () => {
    const alice = await person("Alice");
    const ctx = ctxOf(alice, providerWith([ACME]));
    const library = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "Notes",
    });
    const refused = async (name: string) =>
      updateLibrary(ctx, library.id, { name }).then(
        () => "accepted",
        (e: { fieldErrors?: { name?: string } }) => e.fieldErrors?.name ?? "another error",
      );
    expect(await refused("zero​width")).toBe(
      'Use one line of visible characters. This name holds a zero-width space (U+200B) after "zero": remove it.',
    );
    expect(await refused("two\nlines")).toMatch(/a line break \(U\+000A\) after "two"/);
    expect(await refused("‮abc")).toMatch(/a text-direction control \(U\+202E\) at its start/);
    expect(await refused("١‍٢")).toMatch(/a zero-width joiner \(U\+200D\) after/);
    expect(await refused("aㅤb")).toMatch(/a Hangul filler \(U\+3164\) after "a"/);
    expect(await refused("ㅤ")).toMatch(/U\+3164/);
  });
});

describe("the connections list", () => {
  async function connected(resourceIds: string[] = ["sp-eng", "sp-ops"]) {
    const alice = await person("Alice");
    const fake = providerWith([ACME, account("acct-beta", "Beta", [space("sp-b", "Notes")])]);
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    if (resourceIds.length > 0) await createConnectionLibraries(ctx, { flowId, resourceIds });
    return { alice, fake, ctx, flowId, connection: await connectionOf(alice.organizationId) };
  }

  it("names the libraries of each connection, and says nothing of a client of its own", async () => {
    const { ctx, fake, connection } = await connected();
    await connect(ctx, fake, { accountId: "acct-beta" });
    const list = await listSourceConnections(ctx);
    expect(
      list.map((c) => [c.displayName, c.status, c.libraryNames, c.libraries, c.otherClient]),
    ).toEqual([
      ["Acme", "active", ["Acme/Engineering", "Acme/Operations"], 2, false],
      ["Beta", "active", [], 0, false],
    ]);
    expect(list[0]!.id).toBe(connection.id);
    // Web never hands the page a token, a ciphertext or the client's id.
    expect(Object.keys(list[0]!).filter((k) => /token|cipher|client/i.test(k))).toEqual([
      "otherClient",
    ]);
    // Review of PR #58 (R3): whether Shoko can ask the provider to withdraw at all.
    expect(list.map((c) => c.revocable)).toEqual([true, true]);
    const raw = fakeProvider({ baseUrl: ISSUER, clientId: CLIENT.id, clientSecret: CLIENT.secret });
    const noRevocation: DashboardContext = {
      ...ctx,
      connectionProviders: new Map([["fake", { ...raw, revokeUrl: null }]]),
    };
    expect((await listSourceConnections(noRevocation)).map((c) => c.revocable)).toEqual([
      false,
      false,
    ]);
    // And with no client for the provider on this server.
    expect(
      (await listSourceConnections({ ...ctx, connectionProviders: new Map() })).map((c) => [
        c.configured,
        c.revocable,
      ]),
    ).toEqual([
      [false, false],
      [false, false],
    ]);
  });

  it("removing a connection that has libraries asks for the account's name, typed", async () => {
    const { ctx, connection, alice } = await connected();
    for (const confirmation of [undefined, "", "acme", "Acme Inc", "Fake provider: Acme"]) {
      await expect(
        removeConnection(ctx, connection.id, { libraries: "delete", confirmation }),
        String(confirmation),
      ).rejects.toMatchObject({
        fieldErrors: {
          confirmation: "Type Acme to confirm. 2 libraries are read through this connection.",
        },
      });
    }
    expect((await connectionOf(alice.organizationId)).status).toBe("active");
    expect(h.jobs.enqueueConnectionRevocation).not.toHaveBeenCalled();
    expect((await h.db.select().from(L)).every((l) => l.deletionRequestedAt === null)).toBe(true);
    // Typed, with stray spaces around it.
    expect(
      await removeConnection(ctx, connection.id, { libraries: "keep", confirmation: " Acme " }),
    ).toEqual({ libraries: 2 });
  });

  it("a connection nothing reads through needs no typing", async () => {
    const { ctx, connection } = await connected([]);
    expect(await removeConnection(ctx, connection.id, { libraries: "keep" })).toEqual({
      libraries: 0,
    });
    expect(await listSourceConnections(ctx)).toEqual([]);
  });

  it("a removed connection with kept libraries stays listed until they are gone, and connecting it again is a repair even at the plan's limit", async () => {
    const { ctx, fake, connection, alice } = await connected();
    // The third library: the free plan is full.
    await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "N",
    });
    await removeConnection(ctx, connection.id, { libraries: "keep", confirmation: "Acme" });
    const [listed] = await listSourceConnections(ctx);
    expect(listed).toMatchObject({
      id: connection.id,
      status: "removed",
      libraries: 2,
      libraryNames: ["Acme/Engineering", "Acme/Operations"],
    });
    // A new connection is refused at the limit; this one is repaired.
    await expect(startConnection(ctx, "fake")).rejects.toMatchObject({ code: "at_limit" });
    const finished = await authorize(ctx, fake, { connectionId: connection.id });
    expect(finished).toMatchObject({ connectionId: connection.id, repaired: { libraries: 2 } });
    expect(await connectionOf(alice.organizationId)).toMatchObject({
      id: connection.id,
      status: "active",
    });
    expect((await h.db.select().from(L)).map((l) => l.lastError)).toEqual([null, null, null]);

    // Removed again, then its libraries deleted: nothing left to repair, so it is not listed.
    await removeConnection(ctx, connection.id, { libraries: "keep", confirmation: "Acme" });
    await h.db
      .update(L)
      .set({ deletionRequestedAt: new Date() })
      .where(eq(L.connectionId, connection.id));
    expect(await listSourceConnections(ctx)).toEqual([]);
  });
});

describe("where an authorization ends", () => {
  it("a new connection and Add libraries end on the picker; a repair ends on Libraries, which names it from the database", async () => {
    const alice = await person("Alice");
    const fake = providerWith([ACME]);
    const ctx = ctxOf(alice, fake);
    const first = await authorize(ctx, fake);
    expect(first.repaired).toBeNull();
    expect(connectionPickerTarget(first.flowId)).toBe(
      `/app/libraries/new/connection?flow=${first.flowId}`,
    );
    await createConnectionLibraries(ctx, { flowId: first.flowId, resourceIds: ["sp-eng"] });
    const again = await authorize(ctx, fake, { connectionId: first.connectionId });
    expect(again).toMatchObject({ connectionId: first.connectionId, repaired: null });

    // Review of PR #58 (R2): neither authorization repaired anything, so neither flow (nor
    // the connection's id, which the URL used to carry) produces the notice.
    for (const id of [first.flowId, again.flowId, first.connectionId]) {
      expect(await repairedConnection(ctx, id), id).toBeNull();
    }

    await h.db.update(C).set({ status: "needs_reauth" }).where(eq(C.id, first.connectionId));
    const repaired = await authorize(ctx, fake, { connectionId: first.connectionId });
    expect(repaired.repaired).toEqual({ libraries: 0 });
    expect(connectionRepairedTarget(repaired.flowId)).toBe(
      `/app/libraries?reconnected=${repaired.flowId}`,
    );
    expect(await repairedConnection(ctx, repaired.flowId)).toMatchObject({
      id: first.connectionId,
      displayName: "Acme",
      providerLabel: "Fake provider",
      libraries: 1,
    });
    // The earlier flows still say nothing, and the repairing one stops saying it once the
    // connection is not working, or the flow is over.
    expect(await repairedConnection(ctx, first.flowId)).toBeNull();
    await h.db.update(C).set({ status: "suspended" }).where(eq(C.id, first.connectionId));
    expect(await repairedConnection(ctx, repaired.flowId)).toBeNull();
    await h.db.update(C).set({ status: "active" }).where(eq(C.id, first.connectionId));
    await h.db
      .update(schema.connectionFlows)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.connectionFlows.id, repaired.flowId));
    expect(await repairedConnection(ctx, repaired.flowId)).toBeNull();
  });

  it("the sentence about the libraries matches their number", () => {
    expect(repairedText(0)).toBe("No library is read through it yet.");
    expect(repairedText(1)).toBe("Its library syncs again; nothing was re-indexed from scratch.");
    expect(repairedText(3)).toBe(
      "Its 3 libraries sync again; nothing was re-indexed from scratch.",
    );
  });

  it("the notice is only for the person and session whose authorization repaired it", async () => {
    const alice = await person("Alice");
    const fake = providerWith([ACME]);
    const ctx = ctxOf(alice, fake);
    const { connectionId } = await authorize(ctx, fake);
    await h.db.update(C).set({ status: "needs_reauth" }).where(eq(C.id, connectionId));
    const { flowId } = await authorize(ctx, fake, { connectionId });
    const member = await person("Member");
    await h.join(member, alice.organizationId, "member");
    const admin = await person("Admin");
    await h.join(admin, alice.organizationId, "admin");
    const bob = await person("Bob");
    expect(await repairedConnection(ctxOf(member, fake, alice.organizationId), flowId)).toBeNull();
    expect(await repairedConnection(ctxOf(admin, fake, alice.organizationId), flowId)).toBeNull();
    expect(await repairedConnection(ctxOf(bob, fake), flowId)).toBeNull();
    expect(
      await repairedConnection(
        { ...ctx, actor: { ...ctx.actor, sessionId: "another-session" } },
        flowId,
      ),
    ).toBeNull();
    for (const id of ["", "1", "x".repeat(36), "<script>alert(1)</script>", `${flowId} `]) {
      expect(await repairedConnection(ctx, id), id).toBeNull();
    }
    expect(await repairedConnection(ctx, flowId)).not.toBeNull();
  });
});

describe("a connection whose grant belongs to another of Shoko's clients", () => {
  /** A full free organization whose connection was made through `CLIENT`; web now has `OTHER`. */
  async function changed() {
    const alice = await person("Alice");
    const fake = providerWith([ACME]);
    const before = ctxOf(alice, fake);
    const flowId = await connect(before, fake);
    await createConnectionLibraries(before, {
      flowId,
      resourceIds: ["sp-eng", "sp-ops", "sp-hr"],
    });
    const ctx: DashboardContext = {
      ...before,
      connectionProviders: new Map([
        ["fake", fakeProvider({ baseUrl: ISSUER, clientId: OTHER.id, clientSecret: OTHER.secret })],
      ]),
    };
    return { alice, fake, before, ctx, connection: await connectionOf(alice.organizationId) };
  }

  it("can be authorized again at the plan's limit, which moves it to this server's client", async () => {
    const { alice, fake, before, ctx, connection } = await changed();
    // With the client it was made with, a working connection is not authorized again at
    // the limit (issue #52)...
    await expect(
      startConnection(before, "fake", { connectionId: connection.id }),
    ).rejects.toMatchObject({ code: "at_limit" });
    expect((await listSourceConnections(before))[0]!.otherClient).toBe(false);
    // ...but no sync can read through a grant of another client, so that one is a repair.
    expect((await listSourceConnections(ctx))[0]).toMatchObject({
      status: "active",
      otherClient: true,
    });
    const finished = await authorize(ctx, fake, { connectionId: connection.id });
    expect(finished.connectionId).toBe(connection.id);
    expect(await connectionOf(alice.organizationId)).toMatchObject({
      id: connection.id,
      status: "active",
      clientId: OTHER.id,
    });
    expect((await listSourceConnections(ctx))[0]!.otherClient).toBe(false);
    // A new connection is still refused there.
    await expect(startConnection(ctx, "fake")).rejects.toMatchObject({ code: "at_limit" });
  });

  it("a connection from before the client was recorded (migration 0017) is repaired by Reconnect, which records it", async () => {
    const alice = await person("Alice");
    const fake = providerWith([ACME]);
    const ctx = ctxOf(alice, fake);
    const { connectionId, flowId } = await authorize(ctx, fake);
    await createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-eng"] });
    // What 0017 leaves of such a row.
    await h.db
      .update(C)
      .set({ clientId: schema.UNRECORDED_CLIENT, status: "needs_reauth" })
      .where(eq(C.id, connectionId));
    expect((await listSourceConnections(ctx))[0]).toMatchObject({ status: "needs_reauth" });
    const [row] = await listLibraries(ctx);
    expect(row!.connection).toEqual({ id: connectionId, status: "needs_reauth", provider: "fake" });
    const repaired = await authorize(ctx, fake, { connectionId });
    expect(repaired.repaired).not.toBeNull();
    expect(await connectionOf(alice.organizationId)).toMatchObject({
      status: "active",
      clientId: CLIENT.id,
    });
  });
});

describe("a library whose connection stopped", () => {
  async function stopped(status: "needs_reauth" | "removed" | "suspended") {
    const alice = await person("Alice");
    const fake = providerWith([ACME]);
    const ctx = ctxOf(alice, fake);
    const flowId = await connect(ctx, fake);
    const [library] = await createConnectionLibraries(ctx, { flowId, resourceIds: ["sp-eng"] });
    const other = await createLibrary(ctx, {
      sourceType: "notion",
      values: {},
      credential: "ntn_test",
      name: "Notion",
    });
    const connection = await connectionOf(alice.organizationId);
    await h.db.update(C).set({ status }).where(eq(C.id, connection.id));
    await h.db.update(L).set({ status: "ready", lastSyncedAt: new Date() });
    for (const job of Object.values(h.jobs)) job.mockClear();
    return { alice, fake, ctx, connection, libraryId: library!.id, otherId: other.id };
  }

  it("Sync now is refused with the connection's own message, before a slot is used or anything is queued", async () => {
    for (const [status, message] of [
      ["needs_reauth", reconnectMessage("Fake provider")],
      ["removed", connectionRemovedMessage("Fake provider")],
      ["suspended", connectionSuspendedMessage("Fake provider")],
    ] as const) {
      await h.t.truncateAll();
      const { ctx, libraryId, otherId } = await stopped(status);
      await expect(syncNow(ctx, libraryId), status).rejects.toThrow(message);
      expect(h.jobs.enqueueSync).not.toHaveBeenCalled();
      const [row] = await h.db.select().from(L).where(eq(L.id, libraryId));
      expect(row).toMatchObject({ manualSyncAt: null, status: "ready" });
      expect(
        (await h.db.select().from(schema.auditLog)).filter((a) => a.action === "library.sync"),
      ).toEqual([]);
      // A library that is not read through it syncs as ever.
      await syncNow(ctx, otherId);
      expect(h.jobs.enqueueSync).toHaveBeenCalledTimes(1);
    }
  });

  it("syncs by hand again once the connection works", async () => {
    const { ctx, connection, libraryId } = await stopped("needs_reauth");
    await h.db.update(C).set({ status: "active" }).where(eq(C.id, connection.id));
    await syncNow(ctx, libraryId);
    expect(h.jobs.enqueueSync).toHaveBeenCalledWith(
      expect.objectContaining({ libraryId, trigger: "manual" }),
    );
  });

  it("owners and admins read which connection stopped and what to press; a member reads that it stopped and whom to ask, and nothing of connections", async () => {
    for (const status of ["needs_reauth", "removed", "suspended"] as const) {
      await h.t.truncateAll();
      const { alice, fake, ctx, connection, libraryId, otherId } = await stopped(status);
      const message = connectionStoppedMessage(status, "Fake provider")!;
      const older = connectionStoppedMessage(
        status === "removed" ? "needs_reauth" : "removed",
        "Fake provider",
      )!;
      // What the worker (or the removal) wrote on the library and on its last run.
      await h.db.update(L).set({ status: "error", lastError: message }).where(eq(L.id, libraryId));
      await h.db.insert(schema.syncRuns).values([
        {
          organizationId: alice.organizationId,
          libraryId,
          trigger: "scheduled",
          status: "failed",
          error: message,
        },
        {
          organizationId: alice.organizationId,
          libraryId,
          trigger: "manual",
          status: "failed",
          error: "Another failure.",
        },
        // An older run, failed while the connection was in another state than today's.
        {
          organizationId: alice.organizationId,
          libraryId,
          trigger: "scheduled",
          status: "failed",
          error: older,
        },
      ]);

      const rows = await listLibraries(ctx);
      expect(rows.map((r) => [r.id, r.connection, r.stopped, r.lastError])).toEqual([
        [libraryId, { id: connection.id, status, provider: "fake" }, true, message],
        [otherId, null, false, null],
      ]);
      const forAdmin = (await getLibrary(ctx, libraryId))!;
      expect(forAdmin.library).toMatchObject({ stopped: true, lastError: message });
      expect(forAdmin.runs.map((r) => r.error).sort()).toEqual(
        ["Another failure.", message, older].sort(),
      );

      const member = await person("Member");
      await h.join(member, alice.organizationId, "member");
      const asMember = ctxOf(member, fake, alice.organizationId);
      const seen = await listLibraries(asMember);
      // Granted to Everyone at creation, so the member reads it: stopped, like the admin
      // sees, with a text that asks nothing of them they cannot do.
      const row = seen.find((r) => r.id === libraryId)!;
      expect(row).toMatchObject({
        stopped: true,
        connection: null,
        lastError: STOPPED_FOR_MEMBERS,
      });
      expect(STOPPED_FOR_MEMBERS).toMatch(/Ask an owner or admin/);
      expect(STOPPED_FOR_MEMBERS).not.toMatch(/Reconnect|Add library|press/);
      expect(seen.every((r) => r.connection === null)).toBe(true);
      const forMember = (await getLibrary(asMember, libraryId))!;
      expect(forMember.canManage).toBe(false);
      expect(forMember.library).toMatchObject({ stopped: true, lastError: STOPPED_FOR_MEMBERS });
      expect(forMember.runs.map((r) => r.error).sort()).toEqual(
        ["Another failure.", STOPPED_FOR_MEMBERS, STOPPED_FOR_MEMBERS].sort(),
      );
      expect(JSON.stringify([seen, forMember])).not.toMatch(/Reconnect|from Add library/);
      await expect(syncNow(asMember, libraryId)).rejects.toThrow();
      // Another organization's owner sees none of it.
      const bob = await person("Bob");
      expect(await listLibraries(ctxOf(bob, fake))).toEqual([]);
      expect(await getLibrary(ctxOf(bob, fake), libraryId)).toBeNull();
    }
  });

  it("a library whose connection works reads the same for everyone", async () => {
    const { alice, fake, ctx, connection, libraryId } = await stopped("needs_reauth");
    await h.db.update(C).set({ status: "active" }).where(eq(C.id, connection.id));
    await h.db
      .update(L)
      .set({ status: "error", lastError: "The source is down." })
      .where(eq(L.id, libraryId));
    const member = await person("Member");
    await h.join(member, alice.organizationId, "member");
    for (const who of [ctx, ctxOf(member, fake, alice.organizationId)]) {
      expect((await getLibrary(who, libraryId))!.library).toMatchObject({
        stopped: false,
        lastError: "The source is down.",
      });
    }
  });

  it("a reconnect that another account answers changes nothing", async () => {
    const alice = await person("Alice");
    const fake = providerWith([ACME, account("acct-beta", "Beta", [space("sp-b", "Notes")])]);
    const ctx = ctxOf(alice, fake);
    const { connectionId } = await authorize(ctx, fake);
    await h.db.update(C).set({ status: "needs_reauth" }).where(eq(C.id, connectionId));
    const url = await startConnection(ctx, "fake", { connectionId });
    const back = await fake.approve(url, { accountId: "acct-beta" });
    await expect(
      completeConnection(ctx, "fake", {
        code: back.searchParams.get("code")!,
        state: back.searchParams.get("state")!,
      }),
    ).rejects.toMatchObject({ code: "different_account" });
    expect(await connectionOf(alice.organizationId)).toMatchObject({
      status: "needs_reauth",
      displayName: "Acme",
    });
  });
});
