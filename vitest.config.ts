import { defineConfig } from "vitest/config";

/** Floors of one package: percent of lines, statements, functions and branches covered. */
const floor = (lines: number, statements: number, functions: number, branches: number) => ({
  lines,
  statements,
  functions,
  branches,
});

export default defineConfig({
  test: {
    include: ["{apps,packages}/*/test/**/*.test.ts"],
    // Test files share one Postgres database (shoko_test) and truncate between tests.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // `pnpm test:coverage` (CI) measures and enforces; `pnpm test` and filtered runs do not.
    coverage: {
      provider: "v8",
      // Logic the Vitest suite can reach. React pages and components (apps/web/app,
      // packages/ui) are proven by journeys, not here.
      include: [
        "packages/*/src/**/*.ts",
        "apps/{mcp,worker}/src/**/*.ts",
        "apps/web/lib/**/*.ts",
        "apps/web/proxy.ts",
      ],
      exclude: ["packages/ui/**"],
      // json feeds `pnpm coverage:changed` (scripts/changed-coverage.mjs).
      reporter: ["text-summary", "json-summary", "json"],
      // The ratchet: what was measured, rounded down. Raise a floor when coverage rises;
      // never lower one. A new package gets its own line. They hold for the whole suite only:
      // COVERAGE_FLOORS=off measures a filtered run (one package while iterating).
      thresholds:
        process.env.COVERAGE_FLOORS === "off"
          ? {}
          : {
              "packages/access/src/**": floor(98, 98, 100, 93),
              "packages/auth/src/**": floor(95, 92, 94, 83),
              "packages/billing/src/**": floor(87, 85, 87, 78),
              "packages/config/src/**": floor(97, 95, 98, 94),
              "packages/connectors/src/**": floor(90, 87, 91, 71),
              "packages/db/src/**": floor(72, 73, 70, 69),
              "packages/jobs/src/**": floor(73, 70, 66, 67),
              "packages/mcp-tools/src/**": floor(93, 89, 92, 83),
              "packages/search/src/**": floor(88, 84, 89, 75),
              "apps/mcp/src/**": floor(67, 66, 45, 62),
              "apps/worker/src/**": floor(92, 89, 81, 84),
              "apps/web/{lib/**,proxy.ts}": floor(82, 80, 83, 71),
            },
    },
  },
});
