import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { connectionProviders } from "@shoko/connectors";
import { getDb } from "@shoko/db";
import { handleConnectionWebhook } from "@/lib/connections/webhook";

export const dynamic = "force-dynamic";

/** Bodies larger than this are refused before verifying (a revocation notice is tiny). */
const MAX_BODY = 100_000;

/**
 * A provider's notice that Shoko's application was de-authorized (D25; Linear's
 * "OAuthApp revoked", issue #35). 404 for a provider this server has no client or webhook
 * secret for. The signature is checked over the exact body before anything in it is read
 * (`handleConnectionWebhook`).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider: providerId } = await params;
  const config = getConfig();
  const provider = connectionProviders(config).get(providerId);
  if (!provider?.revocationWebhook) {
    return Response.json({ error: "not_configured" }, { status: 404 });
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return Response.json({ error: "too_large" }, { status: 413 });
  const body = await request.text();
  if (body.length > MAX_BODY) return Response.json({ error: "too_large" }, { status: 413 });
  const outcome = await handleConnectionWebhook(
    getDb(),
    provider,
    { body, headers: request.headers },
    createLogger("web", config.logLevel).child({ component: "connection-webhook" }),
  );
  return Response.json({ result: outcome.result }, { status: outcome.status });
}
