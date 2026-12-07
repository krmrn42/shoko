import { allDocSlugs, guideSlugs, pageSlugs } from "../_lib/content";
import { webUrl } from "../_lib/site";

const fixed = ["/", "/pricing", "/changelog", "/connect"];

// Read the public URL at request time, not build time.
export const dynamic = "force-dynamic";

export function GET() {
  const base = webUrl();
  const paths = [
    ...fixed,
    ...guideSlugs.map((s) => `/${s}`),
    ...allDocSlugs.map((s) => `/docs/${s}`),
    ...pageSlugs.map((s) => `/${s}`),
  ];
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    paths.map((p) => `  <url><loc>${base}${p === "/" ? "" : p}</loc></url>`).join("\n") +
    `\n</urlset>\n`;
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
