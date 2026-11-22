import { startGithubLink } from "@/lib/github/link";
import { errorTarget, githubStep } from "@/lib/github/routes";

export const dynamic = "force-dynamic";

/**
 * The GitHub App's Setup URL (D24): GitHub sends the browser here after an install or an
 * update, with `installation_id` and `setup_action`. Both are attacker-controllable, so
 * neither links anything: `installation_id` is kept only as a hint for preselecting a
 * choice, and the user authorization that follows is the proof.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.get("setup_action") === "request") {
    // An organization member asked an owner to install the app; nothing is installed yet.
    return githubStep("setup", async () => errorTarget("requested"));
  }
  const hint = Number(params.get("installation_id"));
  return githubStep("setup", (ctx) =>
    startGithubLink(ctx, {
      installationHint: Number.isSafeInteger(hint) && hint > 0 ? hint : null,
    }),
  );
}
