/**
 * Run the connect flow against live servers (pnpm dev, or the Docker images):
 *
 *   pnpm --filter @shoko/mcp e2e:live
 *
 * Uses WEB_PUBLIC_URL / MCP_PUBLIC_URL and the database from .env.local. Creates a fresh
 * user, a library, an agent identity and an API key; prints each step.
 *
 * E2E_CLEANUP=1 deletes what the run created afterwards (the user, its personal
 * organization with everything in it, and the registered OAuth client), pass or fail.
 * Use it against production (kb/infra.md "Verify a deploy").
 */
import { getConfig } from "@shoko/config";
import { eq } from "drizzle-orm";
import { closeDb, getDb, schema } from "@shoko/db";
import { createAgentApiKey, createAuth } from "@shoko/auth";
import { callTool, legacyCallTool, runOAuthFlow } from "../test/flow";

const config = getConfig();
const db = getDb();
const http = (url: string, init?: RequestInit) => fetch(url, init);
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
    log: step,
  });

  const [library] = await db
    .insert(schema.libraries)
    .values({
      organizationId: flow.organizationId,
      name: "live-check",
      sourceType: "github_public",
      sourceConfig: { url: "https://github.com/example/example" },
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
