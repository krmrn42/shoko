import { ConnectionError, startConnection, startedFromShoko } from "@/lib/connections/flow";
import { connectionStep } from "@/lib/connections/routes";

export const dynamic = "force-dynamic";

/**
 * A connector tile, or Reconnect (`?connection=<id>`): to the provider's authorization
 * (D25, issue #30). `startConnection` checks the role, the verified address and the rate
 * limits, stores the hashed state and returns the provider's URL. A navigation another
 * site started is refused before anything is stored.
 */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const connection = new URL(request.url).searchParams.get("connection");
  return connectionStep("start", async (ctx) => {
    if (!startedFromShoko(request.headers)) throw new ConnectionError("cross_site");
    return startConnection(ctx, provider, { connectionId: connection });
  });
}
