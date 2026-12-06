import { openIdConfigMetadata } from "@shoko/auth";
import { getAuth } from "@/lib/auth";

// OIDC Discovery at the root (research 1.2). Must include code_challenge_methods_supported.
export const dynamic = "force-dynamic";

export const GET = (req: Request) => openIdConfigMetadata(getAuth())(req);
