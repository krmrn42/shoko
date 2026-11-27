import { Suspense } from "react";
import { Section } from "@shoko/ui";
import { listSignInMethods } from "@shoko/auth/identities";
import type { DashboardContext } from "@/lib/dashboard/context";
import { formatDate, formatRelative } from "@/lib/format";
import {
  allowGoogleIdentityAction,
  removeGoogleIdentityAction,
  signOutEverywhereElseAction,
} from "./sign-in-methods-actions";
import {
  GoogleConfirmationRefused,
  SignInMethodsList,
  type SignInMethodRow,
} from "./sign-in-methods-forms";

/**
 * Settings, "Ways to sign in" (issue #87): every way into the account. The password (set
 * or not), each Google account that signs in to it (the name Google reported, when it was
 * added and last used; removable unless it is the only way in; a removed one can be allowed
 * again), and how many other browsers are signed in, with one control to sign them all
 * out. Self-contained: it reads its own data, so a page shows it with one line.
 *
 * Without a Google client the section stays (decided: it is true, and it is the one place
 * to look for who is signed in), with the password and the other browsers and no word of
 * Google.
 */
export async function SignInMethods({ ctx, email }: { ctx: DashboardContext; email: string }) {
  const methods = await listSignInMethods(ctx.db, {
    userId: ctx.actor.userId,
    sessionId: ctx.actor.sessionId ?? null,
  });
  const google = Boolean(ctx.config.google);
  const label = (name: string) => (name ? `Google: ${name}` : "Google account");
  const others = methods.otherSessions;
  const rows: SignInMethodRow[] = [
    {
      key: "password",
      label: "Password",
      badge: methods.password ? "Set" : "Not set",
      badgeVariant: methods.password ? "solid" : "muted",
      detail: methods.password
        ? `Sign in with ${email} and your password. Change it under Profile.`
        : "This account has no password. Set one under Profile.",
    },
    ...methods.google.map((g): SignInMethodRow => ({
      key: g.id,
      label: label(g.name),
      badge: g.current ? "This browser" : null,
      detail: `Added ${formatDate(g.addedAt)}. ${
        g.lastUsedAt
          ? `Last used: ${formatRelative(g.lastUsedAt).toLowerCase()}.`
          : "Not used since."
      }`,
      change: g.removal ? { kind: "remove", id: g.id, proof: g.removal } : "only-way-in",
    })),
    ...methods.removed.map((r): SignInMethodRow => ({
      key: r.id,
      label: label(r.name),
      badge: "Removed",
      badgeVariant: "muted",
      detail: `Removed ${formatDate(r.removedAt)}. It cannot sign in to this account.`,
      change: { kind: "allow", id: r.id, proof: r.allowing },
    })),
    {
      key: "other-browsers",
      label: "Other browsers",
      detail:
        others === 0
          ? "No other browser is signed in to this account."
          : `${others} other ${others === 1 ? "browser is" : "browsers are"} signed in to this account. This signs them out without changing your password.`,
      ...(others > 0
        ? { change: { kind: "sign-out", id: "", proof: methods.signingOutOthers } as const }
        : {}),
    },
  ];
  return (
    <Section
      id="sign-in"
      title="Ways to sign in"
      description={
        google ? (
          <span className="[overflow-wrap:anywhere]">
            A Google account that holds {email} is added here the first time you sign in with it,
            and we email you when that happens. Remove one you do not recognise: it can then no
            longer open this account.
          </span>
        ) : undefined
      }
    >
      {google ? (
        <Suspense>
          <GoogleConfirmationRefused />
        </Suspense>
      ) : null}
      <SignInMethodsList
        rows={rows}
        actions={{
          remove: removeGoogleIdentityAction,
          allow: allowGoogleIdentityAction,
          "sign-out": signOutEverywhereElseAction,
        }}
      />
    </Section>
  );
}
