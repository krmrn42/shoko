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
};

export default nextConfig;
