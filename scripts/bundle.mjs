// Bundle a Node service (apps/mcp, apps/worker) into one ESM file with every dependency
// inlined, so the runtime Docker image needs no node_modules.
// Usage: node ../../scripts/bundle.mjs <entry> <outfile>
import { build } from "esbuild";

const [entry, outfile] = process.argv.slice(2);
if (!entry || !outfile) {
  console.error("usage: bundle.mjs <entry> <outfile>");
  process.exit(1);
}

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
  minify: false,
  legalComments: "none",
  // pg's optional native binding is never used.
  external: ["pg-native"],
  banner: {
    js: [
      'import { createRequire as __shokoCreateRequire } from "node:module";',
      "const require = __shokoCreateRequire(import.meta.url);",
    ].join("\n"),
  },
  logLevel: "info",
});
