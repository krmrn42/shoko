import { startGithubLink } from "@/lib/github/link";
import { githubStep } from "@/lib/github/routes";

export const dynamic = "force-dynamic";

/**
 * "Continue to your repositories" (D24, D25): straight to GitHub's user authorization, for
 * when GitHub's installation page did not send the browser back (it does not when the app
 * is already installed on the chosen account and nothing was changed).
 */
export async function GET() {
  return githubStep("authorize", (ctx) => startGithubLink(ctx));
}
