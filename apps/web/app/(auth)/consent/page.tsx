import { headers } from "next/headers";
import { getAuth } from "@shoko/auth";
import { AuthFrame, Notice } from "@shoko/ui";
import { requireSession } from "@/lib/auth";
import { describeScopes, first, hostOf, toQueryString } from "@/lib/oauth";
import { ConsentForm } from "./consent-form";

export const metadata = { title: "Allow access" };

/**
 * Minimal OAuth consent (phase 1). Shows the client, the redirect host and the scopes in
 * plain words. Library narrowing and an organization picker come with the dashboard.
 */
export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const session = await requireSession(`/consent?${toQueryString(params)}`);
  const clientId = first(params.client_id) ?? "";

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

  const name = client.client_name ?? "An application";
  // For CIMD clients the client id is a URL: name its host, not the self-asserted name.
  const clientHost = hostOf(clientId);
  const redirectHost = hostOf(first(params.redirect_uri));
  const scopes = describeScopes(first(params.scope));
  const orgName = session.session.activeOrganizationId ? await activeOrgName() : null;

  return (
    <AuthFrame title={`Allow ${name}?`}>
      <dl className="space-y-3 text-sm">
        {clientHost ? (
          <div>
            <dt className="text-muted">Published by</dt>
            <dd className="font-mono">{clientHost}</dd>
          </div>
        ) : null}
        {redirectHost ? (
          <div>
            <dt className="text-muted">Will return to</dt>
            <dd className="font-mono">{redirectHost}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-muted">Signed in as</dt>
          <dd>
            {session.user.email}
            {orgName ? ` in ${orgName}` : ""}
          </dd>
        </div>
      </dl>
      <div className="border border-line p-4">
        <p className="mb-2 text-sm font-medium">It will be able to:</p>
        <ul className="list-inside list-disc space-y-1 text-sm">
          {scopes.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">Read-only. It cannot change anything.</p>
      </div>
      <ConsentForm />
    </AuthFrame>
  );
}

async function activeOrgName() {
  const org = await getAuth()
    .api.getFullOrganization({ headers: await headers() })
    .catch(() => null);
  return org?.name ?? null;
}
