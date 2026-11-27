import { Suspense } from "react";
import { Badge, List, ListItem, Section } from "@shoko/ui";
import { listSignInMethods } from "@shoko/auth/identities";
import type { DashboardContext } from "@/lib/dashboard/context";
import { formatDate, formatRelative } from "@/lib/format";
import { allowGoogleIdentityAction, removeGoogleIdentityAction } from "./sign-in-methods-actions";
import { GoogleConfirmationRefused, GoogleIdentityRow } from "./sign-in-methods-forms";

/**
 * Settings, "Ways to sign in" (issue #87): every way into the account. The password (set
 * or not) and each Google account that signs in to it, with the name Google reported, when
 * it was added and last used; each Google account can be removed unless it is the only way
 * in, and a removed one can be allowed again. Self-contained: it reads its own data, so a
 * page shows it with one line.
 */
export async function SignInMethods({ ctx, email }: { ctx: DashboardContext; email: string }) {
  const methods = await listSignInMethods(ctx.db, {
    userId: ctx.actor.userId,
    sessionId: ctx.actor.sessionId ?? null,
  });
  const google = Boolean(ctx.config.google);
  const label = (name: string) => (name ? `Google: ${name}` : "Google account");
  return (
    <Section
      id="sign-in"
      title="Ways to sign in"
      description={
        google
          ? `A Google account that holds ${email} is added here the first time you sign in with it, and we email you when that happens. Remove one you do not recognise: it can then no longer open this account.`
          : undefined
      }
    >
      <Suspense>
        <GoogleConfirmationRefused />
      </Suspense>
      <List className="max-w-2xl">
        <ListItem
          aside={
            <Badge variant={methods.password ? "solid" : "muted"}>
              {methods.password ? "Set" : "Not set"}
            </Badge>
          }
        >
          <span className="block text-sm font-medium">Password</span>
          <span className="block text-xs text-muted">
            {methods.password
              ? `Sign in with ${email} and your password. Change it under Profile.`
              : "This account has no password. Set one under Profile."}
          </span>
        </ListItem>
        {methods.google.map((g) => (
          <GoogleIdentityRow
            key={g.id}
            id={g.id}
            kind="remove"
            action={removeGoogleIdentityAction}
            label={label(g.name)}
            badge={g.current ? "This browser" : null}
            detail={`Added ${formatDate(g.addedAt)}. ${
              g.lastUsedAt
                ? `Last used: ${formatRelative(g.lastUsedAt).toLowerCase()}.`
                : "Not used since."
            }`}
            proof={g.removal}
          />
        ))}
        {methods.removed.map((r) => (
          <GoogleIdentityRow
            key={r.id}
            id={r.id}
            kind="allow"
            action={allowGoogleIdentityAction}
            label={label(r.name)}
            badge="Removed"
            detail={`Removed ${formatDate(r.removedAt)}. It cannot sign in to this account.`}
            proof={r.allowing}
          />
        ))}
      </List>
    </Section>
  );
}
