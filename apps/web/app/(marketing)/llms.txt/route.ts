import { allDocSlugs, getDoc, getGuide, guideSlugs, pageSlugs, getPage } from "../_lib/content";
import { mcpEndpoint, siteConfig, webUrl } from "../_lib/site";

// Read the public URLs at request time, not build time (like robots.txt and sitemap.xml).
export const dynamic = "force-dynamic";

/** llms.txt (llmstxt.org): H1, blockquote summary, then H2 sections of links to markdown. */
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
