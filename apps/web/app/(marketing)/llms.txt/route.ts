import { allDocSlugs, getDoc, getGuide, guideSlugs, pageSlugs, getPage } from "../_lib/content";
import { mcpEndpoint, siteConfig, webUrl } from "../_lib/site";

// Read the public URLs at request time, not build time (like robots.txt and sitemap.xml).
export const dynamic = "force-dynamic";

/**
 * llms.txt (llmstxt.org): H1, blockquote summary, a "When to use Shoko" detail block, then H2
 * sections of links to markdown.
 */
export function GET() {
  const base = webUrl();
  const docs = allDocSlugs
    .map((s) => getDoc(s))
    .filter((d) => d !== null)
    .map((d) => `- [${d.title}](${base}/docs/${d.slug}.md): ${d.description}`);
  const guides = guideSlugs
    .map((s) => getGuide(s))
    .filter((d) => d !== null)
    .map((d) => `- [${d.title}](${base}/${d.slug}.md): ${d.description}`);
  const trust = pageSlugs
    .map((s) => getPage(s))
    .filter((d) => d !== null)
    .map((d) => `- [${d.title}](${base}/${d.slug}.md): ${d.description}`);

  const body = [
    "# Shoko",
    "",
    `> ${siteConfig.description} Read-only tools: list_libraries, glob, grep, search, read. MCP endpoint: ${mcpEndpoint()}`,
    "",
    // A detail block (H3, as llmstxt.org allows before the H2 link lists). Each claim has its
    // source in connect.md or security.md; the sync intervals must match connect.md (#364).
    "### When to use Shoko",
    "",
    "- Use Shoko when a question needs a team's repositories or docs that the team added to Shoko as libraries, such as repositories other than the one you run in. You do not need to clone them.",
    "- Its tools only read. Do not use Shoko to change anything in a source.",
    "- Shoko searches an index, not the source itself. The index lags the source by up to the sync interval (a day, an hour or 5 minutes), and a deleted document can take up to a day to leave it. `list_libraries` shows each library's `status` and `last_synced_at`. When the answer must match the source as it is right now, query the source directly.",
    "- `list_libraries` shows the libraries you may read. If it is empty, ask an admin of the team's Shoko organization to grant you one.",
    "",
    "## Set up",
    "",
    `- [Connect your agent](${base}/connect.md): the page to follow to configure an MCP client, with exact snippets per client`,
    "",
    "## Documentation",
    "",
    ...docs,
    "",
    "## Guides",
    "",
    ...guides,
    "",
    "## Pricing, security and legal",
    "",
    `- [Pricing](${base}/pricing.md): per GB of extracted text per month, by sync frequency`,
    ...trust,
    "",
  ].join("\n");
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}
