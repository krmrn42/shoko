import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import type { Auth } from "./server";

/**
 * Better Auth's discovery documents, adjusted to what Shoko's endpoints accept: the
 * revocation endpoint (revocation.ts) takes public clients, so `none` is listed next to
 * the secret methods (RFC 8414 `revocation_endpoint_auth_methods_supported`).
 */
function adjust(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    const res = await handler(request);
    if (!res.ok) return res;
    const doc = (await res.json()) as Record<string, unknown>;
    const methods = doc.revocation_endpoint_auth_methods_supported;
    if (Array.isArray(methods) && !methods.includes("none")) {
      doc.revocation_endpoint_auth_methods_supported = [...methods, "none"];
    }
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    return new Response(JSON.stringify(doc), { status: res.status, headers });
  };
}

export function authServerMetadata(auth: Auth) {
  return adjust(oauthProviderAuthServerMetadata(auth));
}

export function openIdConfigMetadata(auth: Auth) {
  return adjust(oauthProviderOpenIdConfigMetadata(auth));
}
