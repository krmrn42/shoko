"use client";

import { createAuthClient } from "better-auth/react";
import { organizationClient } from "better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";

/** The `code` of the error a call gets when its request never reached the server. */
export const SERVER_UNREACHABLE = "SERVER_UNREACHABLE";
/** What a form shows for it, unless it has better words of its own. */
export const SERVER_UNREACHABLE_MESSAGE = "Could not reach the server. Try again.";

/**
 * `fetch`, except that a request which could not be sent or answered (offline, a dropped
 * connection, a blocked request: `fetch` rejects with a TypeError) comes back as an error
 * answer like any other, with the code `SERVER_UNREACHABLE`. The client's calls then never
 * reject for it, so a form that handles `{ error }` also handles this, instead of staying
 * disabled on "Signing in" with nothing said and an unhandled rejection in the console.
 *
 * Only that: a request someone aborted (`AbortError`) and any other error are thrown on as
 * they are, so a bug is not reported to the person as a network problem.
 *
 * The answer is a 503 made here, not one the server sent. If better-fetch's `retry` is ever
 * configured on this client, it would retry on it like on a real 503.
 */
export async function fetchOrUnreachable(
  send: typeof fetch,
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): Promise<Response> {
  try {
    return await send(input, init);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return Response.json(
      { code: SERVER_UNREACHABLE, message: SERVER_UNREACHABLE_MESSAGE },
      { status: 503, statusText: "Server unreachable" },
    );
  }
}

/**
 * Browser auth client for apps/web. Same-origin, so no baseURL: requests go to
 * /api/auth on whatever host served the page.
 */
export const authClient = createAuthClient({
  plugins: [organizationClient(), oauthProviderClient()],
  fetchOptions: {
    // The page's `fetch` at the time of the call, not at the time this module loaded.
    customFetchImpl: (input, init) => fetchOrUnreachable(globalThis.fetch, input, init),
  },
});

export const { signIn, signUp, signOut, useSession, organization, useActiveOrganization } =
  authClient;
