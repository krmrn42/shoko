import { Guide } from "../_components/guide";
import { guideMetadata } from "../_lib/metadata";

const slug = "claude-code-multiple-repos";

export const metadata = guideMetadata(slug);

export default function ClaudeCodeMultipleReposPage() {
  return <Guide slug={slug} />;
}
