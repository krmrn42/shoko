/**
 * Run the connect flow against live servers (pnpm dev, or the Docker images):
 *
 *   pnpm --filter @shoko/mcp e2e:live
 *
 * Uses WEB_PUBLIC_URL / MCP_PUBLIC_URL and the database from .env.local. Creates a fresh
 * user (`delivered+flow-…@resend.dev`, so the verification email Resend sends reaches nobody),
 * a library, an agent identity and an API key; prints each step.
 *
 * When TURBOPUFFER_API_KEY is set (same value for this script and the MCP server), it also
 * indexes two small documents into the library (namespace `dev_lib_test-…`, deleted at the end)
 * and calls glob, grep, search and read over both the OAuth token and the API key.
 *
 * The flow's throwaway address is marked verified directly in the database (an unverified
 * account cannot sign in), so no inbox is needed.
 *
 * E2E_CLEANUP=1 deletes what the run created afterwards (the user, its personal
 * organization with everything in it, and the registered OAuth client), pass or fail.
 * Use it against production (kb/infra.md "Verify a deploy").
 */
import { randomBytes } from "node:crypto";
import { getConfig } from "@shoko/config";
import { eq } from "drizzle-orm";
import { closeDb, getDb, schema } from "@shoko/db";
import { createAgentApiKey, createAuth } from "@shoko/auth";
import { createLibraryIndexFromConfig } from "@shoko/search";
import { callTool, legacyCallTool, runOAuthFlow } from "../test/flow";

const config = getConfig();
const db = getDb();
const http = (url: string, init?: RequestInit) => fetch(url, init);
const index = createLibraryIndexFromConfig(config);
let indexedLibrary: string | null = null;
const step = (name: string, detail?: unknown) =>
  console.log(
    `✓ ${name}${detail === undefined ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`,
  );

let flow: Awaited<ReturnType<typeof runOAuthFlow>> | undefined;
try {
  flow = await runOAuthFlow({
    http,
    webUrl: config.web.publicUrl,
    mcpUrl: config.mcp.publicUrl,
    // An unverified account cannot sign in (security review N1). This script runs with the
    // target's database, so it marks its own throwaway address verified there, as an
    // operator would; it never reads anyone's inbox.
    verifyEmail: async (email) => {
      const updated = await db
        .update(schema.users)
        .set({ emailVerified: true })
        .where(eq(schema.users.email, email))
        .returning({ id: schema.users.id });
      if (updated.length !== 1) throw new Error("the flow's sign-up created no account");
      step("operator marked the throwaway address verified");
    },
    log: step,
    // Sign-up sends a real verification email in production: Resend's test address accepts
    // it and reaches nobody (never a made-up domain, which would bounce and hurt the sender).
    email: (label) => `delivered+flow-${label}@resend.dev`,
  });

  const [library] = await db
    .insert(schema.libraries)
    .values({
      // test- prefix: the turbopuffer namespace becomes dev_lib_test-…, the throwaway prefix.
      id: `test-${randomBytes(8).toString("hex")}`,
      organizationId: flow.organizationId,
      name: "live-check",
      sourceType: "github_public",
      sourceConfig: { repo: "example/example" },
      embeddingProvider: "fake",
      embeddingModel: "fake",
    })
    .returning();
  step("library row created", { id: library!.id });

  const modern = await callTool(http, config.mcp.publicUrl, flow.accessToken, "list_libraries");
  step("list_libraries over OAuth (2026-07-28 client)", modern.result.structuredContent);

  const legacy = await legacyCallTool(
    http,
    config.mcp.publicUrl,
    flow.accessToken,
    "list_libraries",
  );
  step("list_libraries over OAuth (2025-06-18 initialize)", {
    initStatus: legacy.initStatus,
    callStatus: legacy.callStatus,
    libraries: (legacy.call.result as { structuredContent: unknown }).structuredContent,
  });

  const [agent] = await db
    .insert(schema.agentIdentities)
    .values({ organizationId: flow.organizationId, name: "live-agent" })
    .returning();
  const [group] = await db
    .insert(schema.groups)
    .values({ organizationId: flow.organizationId, name: "live-agents" })
    .returning();
  await db.insert(schema.groupMembers).values({
    organizationId: flow.organizationId,
    groupId: group!.id,
    principalType: "agent",
    principalId: agent!.id,
  });
  await db
    .insert(schema.libraryGrants)
    .values({ organizationId: flow.organizationId, groupId: group!.id, libraryId: library!.id });
  const { key } = await createAgentApiKey(db, config.auth.apiKeyPepper, {
    organizationId: flow.organizationId,
    agentIdentityId: agent!.id,
  });
  const viaKey = await callTool(http, config.mcp.publicUrl, key, "list_libraries");
  step(`list_libraries with API key ${key.slice(0, 8)}…`, viaKey.result.structuredContent);

  if (index) {
    indexedLibrary = library!.id;
    await index.upsertDocuments(library!.id, [
      {
        sourceId: "setup",
        path: "docs/setup.md",
        title: "Setup guide",
        content: "# Setup\n\nInstall with pnpm.\nRun the server on port 3000.\n",
      },
      {
        sourceId: "server",
        path: "src/server.ts",
        content: "export function startServer(port: number) {\n  // TODO: graceful shutdown\n}\n",
      },
    ]);
    step("indexed 2 documents in turbopuffer");
    const calls: Array<[string, Record<string, unknown>]> = [
      ["glob", { pattern: "**" }],
      ["grep", { pattern: "^Install", ignore_case: true, context: 1 }],
      ["search", { query: "graceful shutdown", mode: "keyword" }],
      ["read", { library: "live-check", path: "docs/setup.md", start_line: 3 }],
    ];
    for (const [who, bearer] of [
      ["OAuth", flow.accessToken],
      ["API key", key],
    ] as const) {
      for (const [name, args] of calls) {
        const { result } = await callTool(http, config.mcp.publicUrl, bearer, name, args);
        const text = (result.content as Array<{ text: string }>).map((c) => c.text).join("\n");
        if (result.isError) throw new Error(`${name} via ${who} failed: ${text}`);
        step(`${name} via ${who}`, `\n${text}`);
      }
    }
  } else step("search tools skipped (TURBOPUFFER_API_KEY not set)");

  const auth = createAuth({ config, db, nextjs: false });
  const forged = await auth.api.signJWT({
    body: {
      payload: {
        iss: config.auth.issuer,
        sub: flow.userId,
        aud: `${config.mcp.publicUrl}/not-mcp`,
        azp: flow.clientId,
        scope: "libraries:read",
        org: flow.organizationId,
        exp: Math.floor(Date.now() / 1000) + 600,
      },
    },
  });
  const wrongAud = await http(`${config.mcp.publicUrl}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${forged.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  if (wrongAud.status !== 401) throw new Error(`wrong-audience token returned ${wrongAud.status}`);
  step("wrong-audience token rejected", {
    status: wrongAud.status,
    "www-authenticate": wrongAud.headers.get("www-authenticate"),
  });

  console.log("\nAll live checks passed.");
} finally {
  if (index && indexedLibrary) await index.deleteLibrary(indexedLibrary);
  if (process.env.E2E_CLEANUP === "1" && flow) {
    // Organization first (cascades libraries, groups, grants, agents, keys), then the
    // user (sessions, accounts, tokens, consents), then the DCR client.
    await db.delete(schema.organizations).where(eq(schema.organizations.id, flow.organizationId));
    await db.delete(schema.users).where(eq(schema.users.id, flow.userId));
    await db.delete(schema.oauthClients).where(eq(schema.oauthClients.clientId, flow.clientId));
    step("cleaned up", { organizationId: flow.organizationId, userId: flow.userId });
  }
  await closeDb();
}
