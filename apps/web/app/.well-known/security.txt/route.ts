import { siteConfig, webUrl } from "../../(marketing)/_lib/site";

/** RFC 9116. Renew `Expires` in site.ts at least yearly. */
export function GET() {
  const base = webUrl();
  const body = [
    `Contact: mailto:${siteConfig.contact.security}`,
    `Expires: ${siteConfig.securityTxtExpires}`,
    "Preferred-Languages: en",
    `Canonical: ${base}/.well-known/security.txt`,
    `Policy: ${base}/security`,
    "",
  ].join("\n");
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
