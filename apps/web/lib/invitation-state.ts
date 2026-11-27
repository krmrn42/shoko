import { eq } from "drizzle-orm";
import { schema, type Database } from "@shoko/db";

/**
 * What became of an invitation, as far as the person it was sent to may know:
 * - `pending`: still waiting for their answer;
 * - `accepted`, `rejected`: they answered it;
 * - `gone`: anything else. It was withdrawn, it expired, it never existed, or it was sent
 *   to another address. These are one answer on purpose: the id of someone else's
 *   invitation tells nothing, not even that it exists.
 */
export type InvitationState = "pending" | "accepted" | "rejected" | "gone";

/**
 * The state of invitation `invitationId` for the signed-in person. Better Auth's own
 * `get-invitation` cannot tell these apart: it answers "not found" for every invitation that
 * is no longer pending. The accept page needs the difference after an answer was lost (did
 * the server accept it or not?), so it reads the row here, for the recipient only.
 */
export async function invitationState(
  db: Database,
  person: { email: string; emailVerified: boolean },
  invitationId: string,
  now = new Date(),
): Promise<InvitationState> {
  if (!person.emailVerified || typeof invitationId !== "string" || !invitationId) return "gone";
  const [row] = await db
    .select({
      email: schema.invitations.email,
      status: schema.invitations.status,
      expiresAt: schema.invitations.expiresAt,
    })
    .from(schema.invitations)
    .where(eq(schema.invitations.id, invitationId))
    .limit(1);
  // The same comparison Better Auth makes for the recipient.
  if (!row || row.email.toLowerCase() !== person.email.toLowerCase()) return "gone";
  if (row.status === "accepted" || row.status === "rejected") return row.status;
  if (row.status !== "pending" || row.expiresAt < now) return "gone";
  return "pending";
}
