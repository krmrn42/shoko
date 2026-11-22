/**
 * Second security review I-9 (GitHub): a public GitHub library whose repository was made
 * private stops syncing with a clear message and indexes nothing more, even though
 * Shoko's own GITHUB_TOKEN could still read it. Recorded HTTP, real connector and engine.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createGithubConnector } from "@shoko/connectors";
import { schema, type Database } from "@shoko/db";
import { setupTestDatabase } from "@shoko/db/testing";
import { runSyncSlice } from "../src/sync/engine";
import { engineDeps, FakeSource, makeLibrary, makeOrg } from "./support";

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

const API = "https://api.github.com/repos/acme/docs";
const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });

function github(state: { private: boolean; readme: string }) {
  const requests: string[] = [];
  const fetch = async (input: string | URL): Promise<Response> => {
    const url = new URL(input);
    requests.push(url.pathname);
    const path = url.pathname.replace("/repos/acme/docs", "");
    if (path === "")
      return json({
        default_branch: "main",
        private: state.private,
        visibility: state.private ? "private" : "public",
      });
    if (path === "/commits/main") {
      const sha = state.readme.length.toString(16).padStart(40, "0");
      return json({ sha, commit: { tree: { sha: `t${state.readme.length}` } } });
    }
    if (path.startsWith("/git/trees/"))
      return json({
        truncated: false,
        tree: [
          {
            path: "README.md",
            mode: "100644",
            type: "blob",
            sha: `b${state.readme.length}`,
            size: state.readme.length,
          },
        ],
      });
    if (path.startsWith("/git/blobs/")) return new Response(state.readme);
    throw new Error(`unexpected request ${url.href}`);
  };
  return { fetch, requests };
}

it("stops syncing a public library once its repository is private, adding nothing", async () => {
  const org = await makeOrg(db);
  const lib = await makeLibrary(db, org, {
    sourceType: "github_public",
    sourceConfig: { repo: "acme/docs" },
  });
  const state = { private: false, readme: "public readme\n" };
  const gh = github(state);
  const connector = createGithubConnector("github_public", {
    fetch: gh.fetch,
    publicToken: "shoko-owned-token",
  });
  const deps = engineDeps(db, new FakeSource(), { connectorFor: () => connector });
  const req = { organizationId: org, libraryId: lib.id, trigger: "manual" as const, full: true };
  expect(await runSyncSlice(deps, req)).toMatchObject({ outcome: "succeeded" });
  expect(deps.index.documents(lib.id).map((d) => d.content)).toEqual(["public readme\n"]);

  // The owner makes the repository private and pushes something secret.
  state.private = true;
  state.readme = "PRIVATE secret plans\n";
  gh.requests.length = 0;
  const out = await runSyncSlice(deps, req);
  expect(out).toMatchObject({
    outcome: "failed",
    error: expect.stringMatching(/acme\/docs is no longer public on GitHub/),
  });
  // Only the visibility check was made; nothing was listed, fetched or indexed.
  expect(gh.requests).toEqual([API.replace("https://api.github.com", "")]);
  expect(deps.index.documents(lib.id).map((d) => d.content)).toEqual(["public readme\n"]);
  const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, lib.id));
  expect(row).toMatchObject({ status: "error" });
  expect(row!.lastError).toMatch(/no longer public/);
});
