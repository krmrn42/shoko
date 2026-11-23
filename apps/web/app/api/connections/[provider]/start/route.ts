import { connectionStep } from "@/lib/connections/routes";
import { startStep } from "@/lib/connections/steps";

export const dynamic = "force-dynamic";

/**
 * A connector tile, or Reconnect (`?connection=<id>`): to the provider's authorization
 * (D25, issue #30). `startStep` refuses a navigation another site started; `startConnection`
 * checks the role, the verified address and the limits, and stores the hashed state.
 */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  return connectionStep("start", (ctx) => startStep(ctx, provider, request));
}
