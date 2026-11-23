import { getConfig } from "@shoko/config";
import { installUrl } from "@shoko/connectors";
import { GithubLinkError } from "@/lib/github/link";
import { githubStep } from "@/lib/github/routes";
import { requireManage } from "@/lib/dashboard/roles";

export const dynamic = "force-dynamic";

/**
 * The GitHub tile (D24, D25): to GitHub's installation page, where the person installs the
 * app on a new account or changes the repositories of an installed one. GitHub then sends
 * the browser to the setup URL (`/api/github/setup`), which starts the user authorization
 * that proves what the person can access. Nothing is linked here.
 */
export async function GET() {
  return githubStep("install", async (ctx) => {
    await requireManage(ctx, "library.manage");
    const config = getConfig();
    if (!config.githubApp.user) throw new GithubLinkError("not_configured");
    return installUrl(config.githubApp.slug);
  });
}
