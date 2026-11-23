import { connectionStep } from "@/lib/connections/routes";
import { callbackStep } from "@/lib/connections/steps";

export const dynamic = "force-dynamic";

/**
 * The provider's redirect URI (D25, issue #30): `code` and `state`, or `error`
 * (`callbackStep`). The response carries `Referrer-Policy: no-referrer` (proxy.ts) and
 * redirects at once, so the code, which is already exchanged by then, is not passed on.
 */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  return connectionStep("callback", (ctx) => callbackStep(ctx, provider, request));
}
