/**
 * End-to-end proof of the integrated system against live local servers. Run it through
 * `scripts/e2e-local.sh`, which starts web, mcp and worker with the right environment:
 *
 *   E2E_LIVE=1 E2E_PASS=fake   scripts/e2e-local.sh   # volume, slices, re-sync
 *   E2E_LIVE=1 E2E_PASS=voyage scripts/e2e-local.sh   # real Voyage embeddings
 *
 * Path exercised: sign-up on web -> dashboard operations (apps/web/lib/dashboard, the same
 * code the server actions call, with the real @shoko/jobs) -> worker over HTTP -> the Shoko
 * GitHub App (installation check, token minted per slice) -> real GitHub connector -> real
 * turbopuffer index -> MCP over HTTP with an OAuth token (scripted flow) and an agent API
 * key -> re-sync -> deletion.
 *
 * GitHub is read only through an installation of the Shoko GitHub App (D25), so the run
 * needs one: E2E_GITHUB_INSTALLATION_ID and E2E_REPO (owner/name, covered by it), and the
 * app's GITHUB_APP_CLIENT_ID and GITHUB_APP_PRIVATE_KEY_FILE in .env.local (a development
 * app, or the key by path; never the key in a file of the repository). The one step not
 * exercised is the person's authorization in a browser on github.com, which a script
 * cannot do: the installation is linked to the test organization directly, then the
 * library goes through the same insert, plan checks and queueing as the checklist
 * (apps/web/test/github-link.test.ts covers the authorization against recorded HTTP).
 * E2E_GREP, E2E_QUERY (default: the repository's name), E2E_REF / E2E_REF2 (tags, for
 * the re-sync step) and E2E_PARAPHRASES must suit that repository.
 *
 * Every library id this script creates is appended to E2E_LEDGER before anything is
 * indexed, and every namespace in the ledger is deleted at the end, also on failure.
 * Prints a step table (step, observed result, ms) and exits non-zero on the first failure.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { eq, desc } from "drizzle-orm";
import { createAuth } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { GithubAppClient } from "@shoko/connectors";
import { closeDb, getDb, schema } from "@shoko/db";
import { createJobs } from "@shoko/jobs";
import { createTurbopufferClient, isNotFound, namespaceForLibrary } from "@shoko/search";
import type { DashboardContext } from "../../web/lib/dashboard/context";
import { createAgent, createApiKey } from "../../web/lib/dashboard/agents";
import { createGroup } from "../../web/lib/dashboard/groups";
import { deleteLibrary, insertLibraries, syncNow } from "../../web/lib/dashboard/libraries";
import { inviteMember } from "../../web/lib/dashboard/members";
import { callTool, CookieJar, runOAuthFlow, type Http } from "../test/flow";

const config = getConfig();
const db = getDb();
const http: Http = (url, init) => fetch(url, init);
const WEB = config.web.publicUrl;
const MCP = config.mcp.publicUrl;
const PASS = (process.env.E2E_PASS ?? "fake") as "fake" | "voyage";
const LEDGER = process.env.E2E_LEDGER ?? "/tmp/shoko-e2e-ledger.txt";
const REPO = process.env.E2E_REPO ?? "";
const INSTALLATION_ID = Number(process.env.E2E_GITHUB_INSTALLATION_ID ?? "");
/** Empty: the default branch. A tag or branch pins the first sync (and E2E_REF2 the re-sync). */
const REF = process.env.E2E_REF ?? "";
const REF2 = process.env.E2E_REF2 ?? "";
const GREP = process.env.E2E_GREP ?? "[A-Za-z]{3}";
/**
 * Keyword search ranks content, not paths, so the default is a word the repository's text
 * holds: its name, which a README usually says (as scripts/smoke-prod.sh does).
 */
const QUERY = process.env.E2E_QUERY || REPO.split("/").pop() || "readme";
if (!REPO || !Number.isSafeInteger(INSTALLATION_ID) || INSTALLATION_ID <= 0) {
  throw new Error(
    "E2E_REPO (owner/name) and E2E_GITHUB_INSTALLATION_ID are required: GitHub is read only through an installation of the Shoko GitHub App (D25)",
  );
}
if (!config.githubApp.app) {
  throw new Error(
    "GITHUB_APP_CLIENT_ID and GITHUB_APP_PRIVATE_KEY_FILE are required in .env.local",
  );
}
const githubApp = new GithubAppClient({
  credentials: {
    clientId: config.githubApp.app.clientId,
    appId: config.githubApp.app.appId,
    privateKey: config.githubApp.app.privateKey,
  },
});
/** Under Voyage's free cap (3 requests/minute) each query embedding takes a slot. */
const QUERY_GAP_MS = PASS === "voyage" ? Number(process.env.E2E_QUERY_GAP_MS ?? 21_000) : 0;

if (config.embedding.provider !== PASS) {
  throw new Error(`E2E_PASS=${PASS} but EMBEDDING_PROVIDER=${config.embedding.provider}`);
}
if (!config.turbopuffer) throw new Error("TURBOPUFFER_API_KEY is required (E2E_LIVE=1)");
const tpuf = createTurbopufferClient(config.turbopuffer);

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const rows: Array<{ step: string; result: string; ms: number }> = [];
async function step<T>(name: string, fn: () => Promise<T>, show: (r: T) => string = () => "ok") {
  const started = performance.now();
  try {
    const r = await fn();
    const ms = Math.round(performance.now() - started);
    rows.push({ step: name, result: show(r), ms });
    console.log(`✓ ${name} (${ms} ms): ${show(r)}`);
    return r;
  } catch (error) {
    const ms = Math.round(performance.now() - started);
    rows.push({ step: name, result: `FAILED: ${(error as Error).message}`, ms });
    console.log(`✗ ${name} (${ms} ms): ${(error as Error).message}`);
    throw error;
  }
}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = (r: { content?: unknown }) =>
  ((r.content as Array<{ type: string; text?: string }> | undefined) ?? [])
    .map((c) => c.text ?? "")
    .join("\n");

// ---------------------------------------------------------------------------
// People and tokens
// ---------------------------------------------------------------------------

/**
 * Email verification (security review H2): read the link the web app sent to `email` from
 * its log (the local console fallback prints whole messages outside production; there is
 * no other way around verification) and open it, which verifies and signs in.
 */
async function verifyFromLog(email: string, jar = new CookieJar()) {
  const log = process.env.E2E_WEB_LOG;
  check(log, "E2E_WEB_LOG is not set (run through scripts/e2e-local.sh)");
  let link: string | undefined;
  for (let i = 0; i < 100 && !link; i++) {
    for (const line of readFileSync(log, "utf8").split("\n")) {
      if (!line.includes("email (console fallback)") || !line.includes(email)) continue;
      const message = JSON.parse(line.slice(line.indexOf("{"))) as { to: string; text: string };
      if (message.to === email) link = /https?:\/\/\S+\/verify-email\S+/.exec(message.text)?.[0];
    }
    if (!link) await sleep(100);
  }
  check(link, `no verification email to ${email} in ${log}`);
  // In the browser that signed up: the jar holds the sign-up's cookie (F1).
  const res = await http(link, { redirect: "manual", headers: { Cookie: jar.header() } });
  check(res.status < 400, `verify-email ${res.status}`);
  check(
    res.headers.getSetCookie().some((c) => c.includes("session_token")),
    `verify-email did not sign in (went to ${res.headers.get("location")})`,
  );
  jar.store(res);
  return jar;
}

/** For runOAuthFlow: open the verification link the web app logged for `email`. */
const verifyOwner = async (email: string, signUpCookie: string) => {
  const jar = new CookieJar();
  jar.add(signUpCookie);
  await verifyFromLog(email, jar);
};

async function signUp(name: string) {
  const email = `e2e-${name.toLowerCase()}-${randomBytes(3).toString("hex")}@example.test`;
  const res = await http(`${WEB}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB },
    body: JSON.stringify({ name, email, password: "e2e-local-password-1" }),
  });
  check(res.ok, `sign-up ${res.status}`);
  const signUpJar = new CookieJar();
  signUpJar.store(res);
  const jar = await verifyFromLog(email, signUpJar);
  // The sign-up answer is the same for every address; the session says who this is.
  const session = await http(`${WEB}/api/auth/get-session`, { headers: { Cookie: jar.header() } });
  const { user } = (await session.json()) as { user: { id: string } };
  return { userId: user.id, email, jar };
}

/** DCR + authorize (PKCE, resource) + consent + token for a signed-in browser session. */
async function connectClient(jar: CookieJar) {
  const redirectUri = "http://127.0.0.1:8765/callback";
  const reg = await http(`${WEB}/api/auth/oauth2/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Shoko e2e-local",
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  check(client_id, `DCR ${reg.status}`);
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL(`${WEB}/api/auth/oauth2/authorize`);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: redirectUri,
    scope: "openid offline_access libraries:read",
    state: "s",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${MCP}/mcp`,
  }).toString();
  const authz = await http(authorize.toString(), {
    headers: {
      Cookie: jar.header(),
      Accept: "text/html",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
    },
    redirect: "manual",
  });
  const location =
    authz.status === 302
      ? authz.headers.get("location")
      : ((await authz.json().catch(() => ({}))) as { url?: string }).url;
  check(location, `authorize ${authz.status}`);
  const consentUrl = new URL(location, WEB);
  // Allow names the organization the consent page shows: the session's active one.
  const shown = (
    (await (
      await http(`${WEB}/api/auth/get-session`, { headers: { Cookie: jar.header() } })
    ).json()) as { session: { activeOrganizationId: string } }
  ).session.activeOrganizationId;
  const consent = await http(`${WEB}/api/auth/oauth2/consent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB,
      Cookie: jar.header(),
      "x-shoko-organization": shown,
    },
    body: JSON.stringify({ accept: true, oauth_query: consentUrl.search.slice(1) }),
  });
  const code = new URL(((await consent.json()) as { url: string }).url).searchParams.get("code");
  check(code, `consent ${consent.status}`);
  const token = await http(`${WEB}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id,
      code_verifier: verifier,
      resource: `${MCP}/mcp`,
    }),
  });
  const body = (await token.json()) as { access_token?: string };
  check(body.access_token, `token ${token.status}`);
  return body.access_token;
}

function dashboardFor(userId: string, organizationId: string, cookie: string): DashboardContext {
  const jobs = createJobs({ config });
  return {
    db,
    config,
    auth: createAuth({ config, db, nextjs: false }),
    headers: new Headers({ cookie, origin: WEB }),
    actor: { userId, organizationId },
    jobs: {
      enqueueSync: jobs.enqueueSync,
      enqueueLibraryDeletion: jobs.enqueueLibraryDeletion,
      enqueueConnectionRevocation: jobs.enqueueConnectionRevocation,
    },
  };
}

// ---------------------------------------------------------------------------
// Sync observation
// ---------------------------------------------------------------------------

async function libraryRow(id: string) {
  const [row] = await db.select().from(schema.libraries).where(eq(schema.libraries.id, id));
  return row;
}

async function latestRun(libraryId: string) {
  const [run] = await db
    .select()
    .from(schema.syncRuns)
    .where(eq(schema.syncRuns.libraryId, libraryId))
    .orderBy(desc(schema.syncRuns.createdAt))
    .limit(1);
  return run;
}

/** Poll until the run after `afterRunId` finishes; returns statuses seen and the run. */
async function waitForSync(libraryId: string, afterRunId: string | null, timeoutMs = 20 * 60_000) {
  const seen: string[] = [];
  const started = Date.now();
  for (;;) {
    const lib = await libraryRow(libraryId);
    check(lib, "library disappeared");
    if (seen.at(-1) !== lib.status) seen.push(lib.status);
    const run = await latestRun(libraryId);
    if (run && run.id !== afterRunId && (run.status === "succeeded" || run.status === "failed")) {
      const final = await libraryRow(libraryId);
      if (seen.at(-1) !== final!.status) seen.push(final!.status);
      return { seen, run, library: final! };
    }
    check(Date.now() - started < timeoutMs, `sync did not finish; statuses ${seen.join(" -> ")}`);
    await sleep(250);
  }
}

const runSummary = (r: Awaited<ReturnType<typeof waitForSync>>) =>
  `${r.seen.join(" -> ")}; run ${r.run.status}, slices ${r.run.slices}, seen ${r.run.documentsSeen}, added ${r.run.documentsAdded}, updated ${r.run.documentsUpdated}, deleted ${r.run.documentsDeleted}, skipped ${r.run.documentsSkipped}, bytes ingested ${r.run.bytesIngested}; library ${r.library.documentCount} docs, ${r.library.storedBytes} bytes, embedding ${r.library.embeddingProvider}/${r.library.embeddingModel}${r.run.error ? `; error: ${r.run.error}` : ""}`;

async function namespaceExists(libraryId: string) {
  try {
    await tpuf
      .namespace(namespaceForLibrary(libraryId, config.turbopuffer!.namespacePrefix))
      .metadata();
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}

/**
 * The installation's account and the repository's id, read as the app (an installation
 * token narrowed to metadata, used once here and discarded).
 */
async function installationRepository() {
  const installation = await githubApp.installation(INSTALLATION_ID);
  check(installation?.account, `installation ${INSTALLATION_ID} not found for this app`);
  const listing = await githubApp.installationToken(INSTALLATION_ID, {
    permissions: { metadata: "read" },
  });
  const res = await fetch(`https://api.github.com/repos/${REPO}`, {
    headers: {
      authorization: `Bearer ${listing.token}`,
      accept: "application/vnd.github+json",
      "user-agent": "Shoko e2e",
    },
  });
  check(res.ok, `the installation does not cover ${REPO} (${res.status})`);
  const repository = (await res.json()) as { id: number; full_name: string };
  return { account: installation.account, repository };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

const created: string[] = [];
let exitCode = 0;
try {
  const owner = await step(
    "OAuth connect flow (sign-up A, verification link from the email, DCR, PKCE, consent, token)",
    () => runOAuthFlow({ http, webUrl: WEB, mcpUrl: MCP, verifyEmail: verifyOwner }),
  );
  await step("Owner's address is verified (no session before that, N1)", async () => {
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, owner.userId));
    check(row?.emailVerified, "email not verified");
    return owner.email;
  });
  const asOwner = dashboardFor(owner.userId, owner.organizationId, owner.cookie);

  const { group, agent, apiKey } = await step(
    "Dashboard: group, agent identity in it, API key",
    async () => {
      const group = await createGroup(asOwner, { name: `e2e-readers-${PASS}` });
      const agent = await createAgent(asOwner, {
        name: `e2e-agent-${PASS}`,
        groupIds: [group.id],
        everyone: false,
      });
      const key = await createApiKey(asOwner, agent.id, "e2e");
      return { group, agent, apiKey: key.key };
    },
    (r) => `group ${r.group.id}, agent ${r.agent.id}, key shk_…`,
  );

  const lib = await step(
    `Dashboard: add ${REPO}${REF ? `@${REF}` : ""} through installation ${INSTALLATION_ID} (plan checks, enqueue initial sync)`,
    async () => {
      const { account, repository } = await installationRepository();
      // What createGithubLibraries does once the person's authorization has shown the
      // installation and repository (the browser step this script cannot take).
      await db
        .insert(schema.githubInstallations)
        .values({
          organizationId: owner.organizationId,
          installationId: INSTALLATION_ID,
          accountLogin: account.login,
          accountType: account.type,
          linkedByUserId: owner.userId,
          linkedByGithubLogin: "e2e",
        })
        .onConflictDoNothing();
      const [r] = await insertLibraries(asOwner, {
        plan: "free",
        frequency: "daily",
        groupIds: [group.id],
        everyone: false,
        libraries: [
          {
            name: `e2e-${PASS}-${randomBytes(3).toString("hex")}`,
            sourceType: "github",
            sourceConfig: {
              installationId: INSTALLATION_ID,
              repositoryId: repository.id,
              repo: repository.full_name,
              ...(REF ? { ref: REF } : {}),
            },
            credential: null,
            github: { installationId: INSTALLATION_ID, repositoryId: repository.id },
          },
        ],
      });
      check(r, "no library was created");
      appendFileSync(LEDGER, `${r.id}\n`);
      created.push(r.id);
      check(r.queued, "initial sync was not queued");
      return r;
    },
    (r) =>
      `library ${r.id} (namespace ${namespaceForLibrary(r.id, config.turbopuffer!.namespacePrefix)}), queued`,
  );

  const first = await step(
    "Initial sync via @shoko/jobs -> worker -> GitHub App token -> GitHub -> turbopuffer",
    () => waitForSync(lib.id, null),
    runSummary,
  );
  check(first.run.status === "succeeded" && first.library.status === "ready", runSummary(first));
  check(first.library.embeddingProvider === PASS, "library stamped with the provider used");
  const library = (await libraryRow(lib.id))!;
  const tools = async (bearer: string, who: string) => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const { result } = await callTool(http, MCP, bearer, name, args);
      return result;
    };
    await step(
      `${who}: list_libraries`,
      async () => {
        const r = await call("list_libraries", {});
        const libs = (r.structuredContent as { libraries: Array<{ id: string }> }).libraries;
        check(
          libs.some((l) => l.id === lib.id),
          "library not listed",
        );
        return libs.length;
      },
      (n) => `${n} libraries, includes ${library.name}`,
    );
    const globOut = await step(
      `${who}: glob **/*.md`,
      async () => {
        const r = await call("glob", { pattern: "**/*.md", library: library.name, limit: 5 });
        check(!r.isError && text(r).includes(".md"), text(r));
        return text(r);
      },
      (t) => t.split("\n").slice(0, 3).join(" | "),
    );
    const firstPath = /:([^\s:]+\.md) \(/.exec(globOut)?.[1] ?? "readme.md";
    await step(
      `${who}: grep`,
      async () => {
        const r = await call("grep", {
          pattern: GREP,
          library: lib.id,
          limit: 3,
        });
        check(!r.isError && /:\d+:/.test(text(r)), text(r));
        return text(r);
      },
      (t) => t.split("\n").slice(0, 2).join(" | "),
    );
    for (const mode of ["keyword", "semantic", "hybrid"] as const) {
      await sleep(QUERY_GAP_MS);
      await step(
        `${who}: search mode=${mode}`,
        async () => {
          const r = await call("search", {
            query: QUERY,
            library: lib.id,
            mode,
            limit: 3,
          });
          check(!r.isError && /^1\. /m.test(text(r)), text(r));
          return text(r);
        },
        (t) =>
          t
            .split("\n")
            .filter((l) => /^\d\. /.test(l))
            .join(" | "),
      );
    }
    await step(
      `${who}: read ${firstPath} lines 1-5`,
      async () => {
        const r = await call("read", {
          library: lib.id,
          path: firstPath,
          start_line: 1,
          end_line: 5,
        });
        check(!r.isError && /\b1\t/.test(text(r)), text(r));
        return text(r);
      },
      (t) => t.split("\n")[1]!,
    );
    if (PASS === "voyage") {
      const cases = (process.env.E2E_PARAPHRASES ?? "")
        .split(";")
        .filter(Boolean)
        .map((c) => c.split("=>") as [string, string]);
      for (const [query, expected] of cases) {
        await sleep(QUERY_GAP_MS);
        await step(
          `${who}: semantic paraphrase "${query}" -> ${expected}`,
          async () => {
            const r = await call("search", { query, library: lib.id, mode: "semantic", limit: 3 });
            const top = /^1\. [^:]+:([^:\s]+):/m.exec(text(r))?.[1];
            check(top === expected, `top hit ${top}; output:\n${text(r)}`);
            return top;
          },
          (t) => `top hit ${t}`,
        );
      }
    }
  };

  await tools(owner.accessToken, "OAuth (owner)");
  await tools(apiKey, "API key (agent in granted group)");

  await step("Other organization's token: read -> not found or not accessible", async () => {
    const other = await runOAuthFlow({ http, webUrl: WEB, mcpUrl: MCP, verifyEmail: verifyOwner });
    const { result } = await callTool(http, MCP, other.accessToken, "read", {
      library: lib.id,
      path: "readme.md",
    });
    check(result.isError && /not found or not accessible/i.test(text(result)), text(result));
    const { result: g } = await callTool(http, MCP, other.accessToken, "glob", {
      pattern: "**",
      library: library.name,
    });
    check(g.isError && /not found or not accessible/i.test(text(g)), text(g));
    return text(result);
  });

  await step(
    "Ungranted member of the same organization -> not found or not accessible",
    async () => {
      const member = await signUp("member");
      const invite = await inviteMember(asOwner, { email: member.email, role: "member" });
      const accept = await http(`${WEB}/api/auth/organization/accept-invitation`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, Cookie: member.jar.header() },
        body: JSON.stringify({ invitationId: invite.id }),
      });
      check(accept.ok, `accept-invitation ${accept.status}`);
      const active = await http(`${WEB}/api/auth/organization/set-active`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: WEB, Cookie: member.jar.header() },
        body: JSON.stringify({ organizationId: owner.organizationId }),
      });
      member.jar.store(active);
      check(active.ok, `set-active ${active.status}`);
      const token = await connectClient(member.jar);
      const { result: list } = await callTool(http, MCP, token, "list_libraries", {});
      const libs = (list.structuredContent as { libraries: Array<{ id: string }> }).libraries;
      check(!libs.some((l) => l.id === lib.id), "ungranted member sees the library");
      const { result } = await callTool(http, MCP, token, "search", {
        query: "readme",
        library: lib.id,
        mode: "keyword",
      });
      check(result.isError && /not found or not accessible/i.test(text(result)), text(result));
      return text(result);
    },
  );

  const resync = await step(
    "Re-sync with no change (dashboard Sync now)",
    async () => {
      const before = await latestRun(lib.id);
      await syncNow(asOwner, lib.id);
      return waitForSync(lib.id, before!.id);
    },
    runSummary,
  );
  check(
    resync.run.status === "succeeded" &&
      resync.run.documentsAdded === 0 &&
      resync.run.documentsUpdated === 0 &&
      resync.run.documentsDeleted === 0 &&
      resync.run.bytesIngested === 0,
    `re-sync changed something: ${runSummary(resync)}`,
  );
  await step("Sync now again at once -> refused by the cooldown (H2)", async () => {
    const error = await syncNow(asOwner, lib.id).then(
      () => null,
      (e: Error) => e.message,
    );
    check(error && /once an hour/.test(error), `expected the cooldown, got ${error}`);
    return error;
  });

  if (REF2) {
    await step(
      `Incremental re-sync after moving the library to ${REF2}`,
      async () => {
        // No dashboard control changes the branch of an existing library; this is the
        // one direct write in the script, to the non-secret source_config (and it clears
        // the manual-sync cooldown the previous step proved, instead of waiting an hour).
        await db
          .update(schema.libraries)
          .set({ sourceConfig: { ...library.sourceConfig, ref: REF2 }, manualSyncAt: null })
          .where(eq(schema.libraries.id, lib.id));
        const before = await latestRun(lib.id);
        await syncNow(asOwner, lib.id);
        const r = await waitForSync(lib.id, before!.id);
        check(r.run.status === "succeeded", runSummary(r));
        check(
          r.run.documentsAdded + r.run.documentsUpdated + r.run.documentsDeleted > 0,
          "no change seen",
        );
        return r;
      },
      runSummary,
    );
    await step(
      "After incremental: grep still answers from the new version",
      async () => {
        const { result } = await callTool(http, MCP, owner.accessToken, "grep", {
          pattern: "VERSION",
          library: lib.id,
          glob: "lib/env/data.js",
        });
        check(!result.isError, text(result));
        return text(result);
      },
      (t) => t.split("\n").slice(0, 2).join(" | "),
    );
  }

  await step(
    "Delete library (dashboard) -> worker drops namespace, then rows",
    async () => {
      check(await namespaceExists(lib.id), "namespace missing before delete");
      await deleteLibrary(asOwner, lib.id, library.name);
      const started = Date.now();
      while (await libraryRow(lib.id)) {
        check(Date.now() - started < 120_000, "library row still present after 2 minutes");
        await sleep(250);
      }
      const docs = await db
        .select({ id: schema.documents.id })
        .from(schema.documents)
        .where(eq(schema.documents.libraryId, lib.id));
      check(docs.length === 0, "documents remain");
      check(!(await namespaceExists(lib.id)), "namespace still exists");
      return "row, documents and namespace gone";
    },
    (r) => r,
  );
  void agent;
} catch {
  exitCode = 1;
} finally {
  // Safety net: drop every namespace this script created (also on failure).
  for (const id of created) {
    try {
      await tpuf
        .namespace(namespaceForLibrary(id, config.turbopuffer!.namespacePrefix))
        .deleteAll();
    } catch (error) {
      if (!isNotFound(error))
        console.log(
          `could not delete ${namespaceForLibrary(id, config.turbopuffer!.namespacePrefix)}`,
        );
    }
  }
  console.log("\n| step | observed | ms |\n|---|---|---|");
  for (const r of rows)
    console.log(
      `| ${r.step} | ${r.result.replaceAll("|", "\\|").replaceAll("\n", " ")} | ${r.ms} |`,
    );
  if (existsSync(LEDGER))
    console.log(
      `\nledger ${LEDGER}: ${readFileSync(LEDGER, "utf8").trim().split("\n").length} ids`,
    );
  await closeDb();
  process.exit(exitCode);
}
