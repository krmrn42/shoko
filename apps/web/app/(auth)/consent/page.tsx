import { headers } from "next/headers";
import { readableLibraries } from "@shoko/access";
import { getAuth } from "@shoko/auth";
import { getDb } from "@shoko/db";
import { AuthFrame, Notice } from "@shoko/ui";
import { requireSession } from "@/lib/auth";
import { listMyOrganizations } from "@/lib/dashboard/organization";
import { describeClient, verifiedConsentQuery } from "@/lib/consent";
import { describeScopes, toQueryString } from "@/lib/oauth";
import { ConsentForm } from "./consent-form";
import { OrganizationPicker } from "./organization-picker";

export const metadata = { title: "Allow access" };

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * OAuth consent. Nothing is rendered from the query until Better Auth's signature on it is
 * verified (security review L5). Names who is asking: the verified publisher (host of a
 * CIMD client id), or else where it returns to, with a self-asserted name only as a
 * secondary, unverified label; where it returns, the organization the connection is bound to, and the libraries
 * it will be able to search. The connection is bound to the session's active organization
 * (consentReferenceId in @shoko/auth); switching organization here changes that before
 * Allow. Narrowing to a subset of libraries is not supported by the token format yet.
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
  });
  const redirectHost = who.returnsTo;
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
        {redirectHost ? (
          <div>
            <dt className="text-muted">Will return to</dt>
            <dd className="font-mono">{redirectHost}</dd>
            {LOOPBACK.test(redirectHost) ? (
              <dd className="mt-1 text-xs text-muted">
                A program on this computer. Allow only if you just started it.
              </dd>
            ) : null}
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

      {org ? <ConsentForm /> : null}
      <p className="text-xs text-muted">You can disconnect it at any time from Connect in Shoko.</p>
    </AuthFrame>
  );
}
