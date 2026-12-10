import { getDoc, getGuide, getPage, getText } from "../../../_lib/content";

/**
 * Raw markdown for agents. next.config.ts rewrites `/docs/<path>.md` to `/md/docs/<path>`
 * and `/<page>.md` to `/md/pages/<page>` (`/index.md` is the home page's twin), `/<guide>.md` to `/md/guides/<guide>`. Plain text, no HTML shell. Read per request so
 * the configured public URLs are always current.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ kind: string; slug: string[] }> },
) {
  const { kind, slug } = await params;
  const name = slug.join("/");
  const doc =
    kind === "docs"
      ? getDoc(name)
      : kind === "pages"
        ? name === "index" || name === "pricing" || name === "connect"
          ? getText(name)
          : getPage(name)
        : kind === "guides"
          ? getGuide(name)
          : null;
  if (!doc) return new Response("Not found\n", { status: 404, headers: textHeaders("text/plain") });
  return new Response(doc.markdown, { headers: textHeaders("text/markdown") });
}

function textHeaders(type: string): HeadersInit {
  return {
    "Content-Type": `${type}; charset=utf-8`,
    "Cache-Control": "public, max-age=300, s-maxage=300",
    "X-Content-Type-Options": "nosniff",
  };
}
