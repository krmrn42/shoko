import { headers } from "next/headers";
import { readableLibraries } from "@shoko/access";
import { getAuth } from "@shoko/auth";
import { getConfig } from "@shoko/config";
import { getDb } from "@shoko/db";
import { AuthFrame, Notice } from "@shoko/ui";
import { requireSession } from "@/lib/auth";
import { listMyOrganizations } from "@/lib/dashboard/organization";
import { describeClient, verifiedConsentQuery } from "@/lib/consent";
import { describeScopes, toQueryString } from "@/lib/oauth";
import { ConsentForm } from "./consent-form";
import { OrganizationPicker } from "./organization-picker";

export const metadata = { title: "Allow access" };

/** What a return target other than a web site means, for the person deciding. */
const RETURN_NOTE: Record<"this-computer" | "app", string> = {
  "this-computer": "A program on this computer. Allow only if you just started it.",
  app: "An app on this device. Allow only if you just started it.",
};

/**
 * OAuth consent. Nothing is rendered from the query until Better Auth's signature on it is
 * verified (security review L5). Names who is asking: the verified publisher (host of a
 * CIMD client id), or else where it returns to. A self-asserted name leads only for a
 * known publisher (OAUTH_KNOWN_PUBLISHERS, second review N11); otherwise it is a
 * secondary, unverified label. Where it returns, as the full redirect URI (prominently when
 * that is not the publisher): Allow covers only that address, so a link of the same client
 * to another of its addresses comes back here (consent-return-address.ts in @shoko/auth,
 * issue #145). The organization the connection is bound to, and the libraries it will be
 * able to search. The connection is bound to the session's active organization
 * (consentReferenceId in @shoko/auth); switching organization here changes that before
 * Allow. A client already allowed in several of the person's organizations is sent here on
 * every authorization, so the person names one each time (consent-choice.ts in
 * @shoko/auth, issue #99). Narrowing to a subset of libraries is not supported by the token format yet.
 */
export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const session = await requireSession(`/consent?${toQueryString(params)}`);
  // The secret Better Auth signs with (the newest of BETTER_AUTH_SECRETS, when that is used).
  const query = await verifiedConsentQuery(params, (await getAuth().$context).secret);
  if (!query) {
    return (
      <AuthFrame title="This request has expired">
        <Notice tone="error" title="The authorization request is invalid or too old.">
          Go back to your AI client and connect again.
        </Notice>
      </AuthFrame>
    );
  }
  const clientId = query.get("client_id") ?? "";

  const client = await getAuth()
    .api.getOAuthClientPublic({ query: { client_id: clientId }, headers: await headers() })
    .catch(() => null);

  if (!client) {
    return (
      <AuthFrame title="Unknown application">
        <Notice tone="error" title="This application is not registered." />
      </AuthFrame>
    );
  }

  const who = describeClient({
    clientId,
    clientName: client.client_name,
    redirectUri: query.get("redirect_uri"),
    knownPublishers: getConfig().auth.knownPublishers,
  });
  const returnNote =
    who.returnKind === "this-computer" || who.returnKind === "app"
      ? RETURN_NOTE[who.returnKind]
      : null;
  const scopes = describeScopes(query.get("scope") ?? undefined);
  const db = getDb();
  const orgs = await listMyOrganizations(db, session.user.id);
  const activeId = session.session.activeOrganizationId;
  const org = orgs.find((o) => o.id === activeId) ?? null;
  const libraries = org
    ? await readableLibraries(db, { type: "user", id: session.user.id, organizationId: org.id })
    : [];
  const shown = libraries.slice(0, 8);

  return (
    <AuthFrame title={who.headline}>
      <dl className="space-y-3 text-sm">
        {who.publisher ? (
          <div>
            <dt className="text-muted">Published by</dt>
            <dd className="font-mono">{who.publisher}</dd>
            {who.unverifiedName ? (
              <dd className="mt-1 text-xs text-muted">
                It calls itself “{who.unverifiedName}”. Shoko has not checked that name.
              </dd>
            ) : null}
          </div>
        ) : (
          <div>
            <dt className="text-muted">Published by</dt>
            <dd>Not verified.</dd>
            {who.unverifiedName ? (
              <dd className="mt-1 text-xs text-muted">
                It calls itself “{who.unverifiedName}”. Any application can choose that name.
              </dd>
            ) : null}
          </div>
        )}
        {who.returnsTo && who.returnsElsewhere ? (
          <div className="border-2 border-fg p-3">
            <dt className="font-medium">Returns to</dt>
            <dd className="font-mono text-base font-semibold break-all">{who.returnAddress}</dd>
            <dd className="mt-1 text-xs">
              Not {who.publisher}. {returnNote}
            </dd>
          </div>
        ) : who.returnsTo ? (
          <div>
            <dt className="text-muted">Will return to</dt>
            <dd className="font-mono break-all">{who.returnAddress}</dd>
            {returnNote ? <dd className="mt-1 text-xs text-muted">{returnNote}</dd> : null}
          </div>
        ) : null}
        <div>
          <dt className="text-muted">Signed in as</dt>
          <dd className="break-all">{session.user.email}</dd>
        </div>
      </dl>

      {org ? (
        <>
          <OrganizationPicker
            organizations={orgs.map((o) => ({ id: o.id, name: o.name }))}
            activeId={org.id}
          />
          <div className="space-y-3 border border-line p-4">
            <p className="text-sm font-medium">
              {libraries.length === 0
                ? `You cannot read any library in ${org.name} yet.`
                : `It can search ${libraries.length === 1 ? "1 library" : `${libraries.length} libraries`} in ${org.name}:`}
            </p>
            {shown.length > 0 ? (
              <ul className="space-y-0.5 text-sm">
                {shown.map((l) => (
                  <li key={l.id} className="truncate">
                    {l.name}
                  </li>
                ))}
                {libraries.length > shown.length ? (
                  <li className="text-muted">and {libraries.length - shown.length} more</li>
                ) : null}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                It will see libraries as soon as someone gives you access to them.
              </p>
            )}
            <p className="text-xs text-muted">
              Read-only search. It cannot change anything in Shoko or your sources. It follows your
              access: if you lose access to a library, so does it.
            </p>
          </div>
        </>
      ) : (
        <Notice tone="error" title="You are not in an organization.">
          Create or join one from the dashboard first.
        </Notice>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-muted">What it asks for</summary>
        <ul className="mt-2 list-inside list-disc space-y-1">
          {scopes.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </details>

      {org ? <ConsentForm organizationId={org.id} /> : null}
      <p className="text-xs text-muted">You can disconnect it at any time from Connect in Shoko.</p>
    </AuthFrame>
  );
}
