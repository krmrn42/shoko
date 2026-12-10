import path from "node:path";
import type { NextConfig } from "next";
import { STATIC_SECURITY_HEADERS } from "./lib/security-headers";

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
  // `next dev` prints every request's URL. Not the callbacks': their query carries an
  // authorization code and a state (D24, D25). Production has no such log line; Cloud Run's
  // request log keeps URLs, which is why a code is exchanged and a state spent at once. Nor
  // the analytics forwarding path's (issue #259): one line per batch of events says nothing.
  logging: {
    incomingRequests: {
      ignore: [/^\/api\/github\/callback/, /^\/api\/connections\/[^/]+\/callback/, /^\/ingest\//],
    },
  },
  // Markdown content is read from disk by the raw-markdown route at request time.
  outputFileTracingIncludes: { "/**": ["./content/**/*"] },
  // Pages get these (and the CSP with its nonce) from proxy.ts; this covers build assets.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: Object.entries(STATIC_SECURITY_HEADERS).map(([key, value]) => ({ key, value })),
      },
    ];
  },
  // Billing moved under Settings (issue #61). The old address is in emails already sent, in
  // Stripe's return URLs and in bookmarks; the query (?checkout=...) is carried over.
  async redirects() {
    return [
      {
        source: "/app/billing/:path*",
        destination: "/app/settings/billing/:path*",
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return {
      // Every docs page and every trust page is also served as raw markdown at the same
      // path plus ".md" (research mcp-and-auth 6.2). /connect.md is the agent setup page;
      // /index.md is the home page's (issue #79).
      beforeFiles: [
        { source: "/docs/:path+.md", destination: "/md/docs/:path+" },
        {
          source:
            "/:page(terms|privacy|subprocessors|security|data-processing|pricing|connect|index).md",
          destination: "/md/pages/:page",
        },
        // Problem pages: guideSlugs in app/(marketing)/_lib/content.ts.
        {
          source: "/:guide(claude-code-multiple-repos).md",
          destination: "/md/guides/:guide",
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
