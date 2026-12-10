import { ogCard } from "../_lib/og-card";
import { siteConfig } from "../_lib/site";

// The home page's card. Static: generated once at build.
export const dynamic = "force-static";

export function GET() {
  return ogCard(siteConfig.tagline);
}
