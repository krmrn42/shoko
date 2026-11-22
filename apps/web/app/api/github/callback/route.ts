import { completeGithubLink } from "@/lib/github/link";
import { errorTarget, githubStep } from "@/lib/github/routes";

export const dynamic = "force-dynamic";

/**
 * The GitHub App's callback URL (D24): `code` and `state` from GitHub's user authorization.
 * `completeGithubLink` checks the state against this session before anything else.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.get("error")) return githubStep("callback", async () => errorTarget("denied"));
  return githubStep("callback", async (ctx) => {
    const flowId = await completeGithubLink(ctx, {
      code: params.get("code") ?? "",
      state: params.get("state") ?? "",
    });
    return `/app/libraries/new/github?flow=${flowId}`;
  });
}
