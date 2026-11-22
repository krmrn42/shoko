import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@shoko/auth";

// Better Auth: sign-in, organizations, and the OAuth 2.1 authorization server
// (/api/auth/oauth2/*, /api/auth/jwks). Built lazily so `next build` needs no secrets.
export const dynamic = "force-dynamic";

const handlers = () => toNextJsHandler(getAuth());

export const GET = (req: Request) => handlers().GET(req);
export const POST = (req: Request) => handlers().POST(req);
