import { ogCard } from "../../_lib/og-card";
import { marketingPages } from "../../_lib/pages";

/**
 * Each page's share card (issue #79): /og/<page path>.png, such as /og/docs/quickstart.png,
 * showing the page's title. The home page's card is /og.png. Generated once at build.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

const cardPages = () => marketingPages().filter((p) => p.path !== "/");

export function generateStaticParams(): { path: string[] }[] {
  return cardPages().map((p) => ({ path: `${p.path.slice(1)}.png`.split("/") }));
}

/** The title on the card at /og/<segments>, or null when no page has that card. */
export function ogTitle(segments: string[]): string | null {
  const joined = segments.join("/");
  if (!joined.endsWith(".png")) return null;
  const pagePath = `/${joined.slice(0, -".png".length)}`;
  return cardPages().find((p) => p.path === pagePath)?.title ?? null;
}

export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const title = ogTitle((await params).path);
  if (title === null) return new Response("Not found\n", { status: 404 });
  return ogCard(title);
}
