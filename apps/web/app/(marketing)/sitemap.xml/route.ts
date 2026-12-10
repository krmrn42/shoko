import { lastmod } from "../_lib/lastmod";
import { marketingPages } from "../_lib/pages";
import { webUrl } from "../_lib/site";

// Read the public URL at request time, not build time.
export const dynamic = "force-dynamic";

export function GET() {
  const base = webUrl();
  const urls = marketingPages().map(({ path }) => {
    // When the page's content last changed (lastmod.json), never the time of the request.
    const date = lastmod(path);
    const loc = `<loc>${base}${path === "/" ? "" : path}</loc>`;
    return `  <url>${loc}${date ? `<lastmod>${date}</lastmod>` : ""}</url>`;
  });
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.join("\n") +
    `\n</urlset>\n`;
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
