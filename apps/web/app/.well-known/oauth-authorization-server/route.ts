import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { getAuth } from "@shoko/auth";

// RFC 8414 metadata at the root, because the issuer is the bare web URL (research 1.2,
// option A). Better Auth also serves it under /api/auth; MCP clients look here.
export const dynamic = "force-dynamic";

export const GET = (req: Request) => oauthProviderAuthServerMetadata(getAuth())(req);
