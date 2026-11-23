import { getConfig } from "@shoko/config";
import { createLogger } from "@shoko/config/logger";
import { getDb } from "@shoko/db";
import { handleGithubWebhook } from "@/lib/github/webhook";

export const dynamic = "force-dynamic";

/** Bodies larger than this are refused before verifying (GitHub caps payloads at 25 MB). */
const MAX_BODY = 5_000_000;

/** GitHub App webhooks (D24). 404 while no webhook secret is configured. */
export async function POST(request: Request) {
  const config = getConfig();
  const secret = config.githubApp.webhookSecret;
  if (!secret) return Response.json({ error: "not_configured" }, { status: 404 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return Response.json({ error: "too_large" }, { status: 413 });
  const body = await request.text();
  if (body.length > MAX_BODY) return Response.json({ error: "too_large" }, { status: 413 });
  const outcome = await handleGithubWebhook(
    getDb(),
    {
      secret,
      body,
      signature: request.headers.get("x-hub-signature-256"),
      event: request.headers.get("x-github-event"),
    },
    createLogger("web", config.logLevel).child({ component: "github-webhook" }),
  );
  return Response.json({ result: outcome.result }, { status: outcome.status });
}
