import { startGithubLink } from "@/lib/github/link";
import { githubStep } from "@/lib/github/routes";

export const dynamic = "force-dynamic";

/** "Choose from installed" (D24): straight to GitHub's user authorization. */
export async function GET() {
  return githubStep("authorize", (ctx) => startGithubLink(ctx));
}
