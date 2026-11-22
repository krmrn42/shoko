import { randomBytes } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/** Name and slug for the organization every new user gets on sign-up. */
export function personalOrganizationFor(user: { name?: string | null; email: string }) {
  const local = user.email.split("@")[0] ?? "personal";
  const name = user.name?.trim() || local;
  const base = local
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return { name, slug: `${base || "org"}-${randomBytes(3).toString("hex")}` };
}

/** The organization a fresh session should start in: the user's oldest membership. */
export async function firstOrganizationIdForUser(
  db: Database,
  userId: string,
): Promise<string | null> {
  const rows = await db
    .select({ organizationId: schema.members.organizationId })
    .from(schema.members)
    .where(eq(schema.members.userId, userId))
    .orderBy(asc(schema.members.createdAt))
    .limit(1);
  return rows[0]?.organizationId ?? null;
}
