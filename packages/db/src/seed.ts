/**
 * Local development seed. Run after signing up at least one user:
 *
 *   pnpm db:seed                 # every organization
 *   SEED_ORG_SLUG=ada-1a2b3c pnpm db:seed
 *
 * For each organization it ensures: a public GitHub library, an "Everyone" group holding
 * every member, and a grant of the library to that group. Idempotent.
 */
import { and, eq } from "drizzle-orm";
import { loadLocalEnvFiles } from "@shoko/config";
import { createDb } from "./client";
import {
  groupMembers,
  groups,
  libraries,
  libraryGrants,
  members,
  organizations,
} from "./schema/index";

loadLocalEnvFiles();
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const db = createDb({ url, max: 1 });

try {
  const orgs = process.env.SEED_ORG_SLUG
    ? await db.select().from(organizations).where(eq(organizations.slug, process.env.SEED_ORG_SLUG))
    : await db.select().from(organizations);
  if (orgs.length === 0) {
    console.info(
      "No organizations yet. Sign up at the web app first, then run pnpm db:seed again.",
    );
  }

  for (const org of orgs) {
    const [library] = await db
      .insert(libraries)
      .values({
        organizationId: org.id,
        name: "shoko-example",
        sourceType: "github_public",
        sourceConfig: {
          url: "https://github.com/modelcontextprotocol/modelcontextprotocol",
          branch: "main",
        },
        syncFrequency: "daily",
        status: "pending",
        embeddingProvider: "fake",
        embeddingModel: "fake",
      })
      .onConflictDoUpdate({
        target: [libraries.organizationId, libraries.name],
        set: { updatedAt: new Date() },
      })
      .returning();

    const [group] = await db
      .insert(groups)
      .values({
        organizationId: org.id,
        name: "Everyone",
        description: "Every member of the organization",
      })
      .onConflictDoUpdate({
        target: [groups.organizationId, groups.name],
        set: { updatedAt: new Date() },
      })
      .returning();

    const orgMembers = await db.select().from(members).where(eq(members.organizationId, org.id));
    for (const m of orgMembers) {
      await db
        .insert(groupMembers)
        .values({
          organizationId: org.id,
          groupId: group!.id,
          principalType: "user",
          principalId: m.userId,
        })
        .onConflictDoNothing();
    }

    await db
      .insert(libraryGrants)
      .values({ organizationId: org.id, groupId: group!.id, libraryId: library!.id })
      .onConflictDoNothing();

    const grants = await db
      .select()
      .from(libraryGrants)
      .where(and(eq(libraryGrants.groupId, group!.id), eq(libraryGrants.libraryId, library!.id)));
    console.info(
      JSON.stringify({
        level: "info",
        msg: "seeded",
        organization: org.slug,
        libraryId: library!.id,
        groupId: group!.id,
        members: orgMembers.length,
        grants: grants.length,
      }),
    );
  }
} finally {
  await db.$client.end();
}
