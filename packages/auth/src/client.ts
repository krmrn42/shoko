"use client";

import { createAuthClient } from "better-auth/react";
import { organizationClient } from "better-auth/client/plugins";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";

/**
 * Browser auth client for apps/web. Same-origin, so no baseURL: requests go to
 * /api/auth on whatever host served the page.
 */
export const authClient = createAuthClient({
  plugins: [organizationClient(), oauthProviderClient()],
});

export const { signIn, signUp, signOut, useSession, organization, useActiveOrganization } =
  authClient;
