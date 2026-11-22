/**
 * Which repository files Shoko does not index (D6: binary and vendored files are skipped).
 *
 * Checked on the path first (from the tree listing, before anything is downloaded), then on
 * the content once fetched (binary bytes, Git LFS pointers, minified bundles). Files over
 * the per-file cap are skipped by size in the listing.
 */

/** Any path segment equal to one of these excludes the file. */
export const IGNORED_DIRECTORIES: ReadonlySet<string> = new Set([
  // version control and editors
  ".git",
  ".hg",
  ".svn",
  ".idea",
  // dependencies and vendored code
  "node_modules",
  "bower_components",
  "jspm_packages",
  "vendor",
  "Pods",
  "Carthage",
  ".yarn",
  ".pnpm-store",
  ".venv",
  "venv",
  "site-packages",
  "__pycache__",
  ".tox",
  ".bundle",
  "elm-stuff",
  ".terraform",
  // build output and caches
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".parcel-cache",
  ".cache",
  ".gradle",
  "coverage",
  ".nyc_output",
  "obj",
  "DerivedData",
  "__snapshots__",
]);

/** Exact file names that are generated or carry no prose (lockfiles). */
export const IGNORED_FILES: ReadonlySet<string> = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "bun.lock",
  "deno.lock",
  "Cargo.lock",
  "Gemfile.lock",
  "Pipfile.lock",
  "poetry.lock",
  "uv.lock",
  "pdm.lock",
  "composer.lock",
  "go.sum",
  "flake.lock",
  "mix.lock",
  "Podfile.lock",
  "Package.resolved",
  "packages.lock.json",
  "gradle.lockfile",
  "pubspec.lock",
  ".DS_Store",
]);

/** File name suffixes that are generated (minified bundles, source maps, snapshots). */
export const IGNORED_SUFFIXES: readonly string[] = [
  ".min.js",
  ".min.mjs",
  ".min.css",
  ".bundle.js",
  ".chunk.js",
  ".map",
  ".snap",
  ".pb.go",
  "_pb2.py",
  ".designer.cs",
];

/** Extensions of binary formats. Content is also sniffed, so this list is a fast path. */
export const BINARY_EXTENSIONS: ReadonlySet<string> = new Set(
  (
    "png jpg jpeg gif bmp ico icns webp avif tif tiff psd ai eps heic svgz " +
    "mp3 wav ogg flac aac m4a opus mid midi mp4 m4v mov avi mkv webm wmv flv " +
    "zip gz tgz bz2 xz zst 7z rar tar jar war ear apk ipa dmg iso deb rpm whl egg nupkg " +
    "exe dll so dylib a lib o obj class pyc pyo pyd wasm bin dat node " +
    "pdf doc docx xls xlsx ppt pptx odt ods odp key numbers pages " +
    "ttf otf woff woff2 eot " +
    "db sqlite sqlite3 mdb parquet avro orc feather npy npz pkl pickle h5 hdf5 onnx pt pth ckpt safetensors tflite " +
    "glb gltf fbx blend stl 3ds dae usdz " +
    "keystore jks p12 pfx der"
  ).split(" "),
);

export type SkipReason = "ignored" | "binary" | "too_large" | "lfs_pointer" | "minified";

/** Path-only decision, used while listing. Returns null when the file should be indexed. */
export function skipByPath(path: string): SkipReason | null {
  const segments = path.split("/");
  const name = segments.at(-1) ?? "";
  for (const dir of segments.slice(0, -1)) if (IGNORED_DIRECTORIES.has(dir)) return "ignored";
  if (IGNORED_FILES.has(name)) return "ignored";
  const lower = name.toLowerCase();
  if (IGNORED_SUFFIXES.some((s) => lower.endsWith(s))) return "ignored";
  const dot = lower.lastIndexOf(".");
  if (dot > 0 && BINARY_EXTENSIONS.has(lower.slice(dot + 1))) return "binary";
  return null;
}

const LFS_POINTER = "version https://git-lfs.github.com/spec/v1";
const MINIFIABLE = /\.(m?js|cjs|css)$/i;

/**
 * Content decision, after download. Returns the text when it should be indexed, or the
 * reason it is skipped.
 */
export function decodeText(
  path: string,
  bytes: Uint8Array,
): { text: string } | { skip: SkipReason } {
  const head = bytes.subarray(0, 8000);
  if (head.includes(0)) return { skip: "binary" };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { skip: "binary" };
  }
  if (text.startsWith(LFS_POINTER) && bytes.length < 1024) return { skip: "lfs_pointer" };
  if (MINIFIABLE.test(path) && looksMinified(text)) return { skip: "minified" };
  return { text: text.startsWith("﻿") ? text.slice(1) : text };
}

/** Long files whose lines average over 300 characters are almost always generated. */
function looksMinified(text: string): boolean {
  if (text.length < 2000) return false;
  const lines = text.split("\n").length;
  return text.length / lines > 300;
}
