"use server";

import { headers } from "next/headers";
import { getAuth } from "@shoko/auth";
import { getDb } from "@shoko/db";
import { joinEveryoneAfterInvite } from "@/lib/dashboard/organization";

/**
 * After accepting an invitation, join the organization's Everyone group, if it has one.
 * The organization id is checked against a membership created minutes ago, so this cannot
 * be used to rejoin Everyone after an admin removed you.
 */
export async function joinEveryoneAction(organizationId: string): Promise<void> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return;
  await joinEveryoneAfterInvite({
    db: getDb(),
    actor: { userId: session.user.id, organizationId },
  });
}
