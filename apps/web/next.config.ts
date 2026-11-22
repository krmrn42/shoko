import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Trace files from the monorepo root so the standalone bundle includes workspace packages.
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  transpilePackages: [
    "@shoko/ui",
    "@shoko/auth",
    "@shoko/access",
    "@shoko/db",
    "@shoko/config",
    "@shoko/billing",
    "@shoko/connectors",
    "@shoko/jobs",
  ],
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  devIndicators: false,
  typedRoutes: false,
  // Markdown content is read from disk by the raw-markdown route at request time.
  outputFileTracingIncludes: { "/**": ["./content/**/*"] },
  async rewrites() {
    return {
      // Every docs page and every trust page is also served as raw markdown at the same
      // path plus ".md" (research mcp-and-auth 6.2). /connect.md is the agent setup page.
      beforeFiles: [
        { source: "/docs/:path+.md", destination: "/md/docs/:path+" },
        {
          source: "/:page(terms|privacy|subprocessors|security|data-processing|pricing|connect).md",
          destination: "/md/pages/:page",
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
