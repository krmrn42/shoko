import {
  cancelConnection,
  completeConnection,
  connectionErrorTarget,
  connectionPickerTarget,
} from "@/lib/connections/flow";
import { connectionStep } from "@/lib/connections/routes";

export const dynamic = "force-dynamic";

/**
 * The provider's redirect URI (D25, issue #30): `code` and `state`, or `error`. It does
 * one thing: consume the state, once, for the session that started it
 * (`completeConnection` checks that before anything else). The response carries
 * `Referrer-Policy: no-referrer` (proxy.ts) and redirects at once, so the code, which is
 * already exchanged by then, is not passed on.
 */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const query = new URL(request.url).searchParams;
  const state = query.get("state") ?? "";
  if (query.get("error")) {
    return connectionStep("callback", async (ctx) => {
      await cancelConnection(ctx, provider, state);
      return connectionErrorTarget("denied");
    });
  }
  return connectionStep("callback", async (ctx) =>
    connectionPickerTarget(
      await completeConnection(ctx, provider, {
        code: query.get("code") ?? "",
        state,
        iss: query.get("iss"),
      }),
    ),
  );
}
