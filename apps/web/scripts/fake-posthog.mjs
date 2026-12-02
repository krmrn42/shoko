// A stand-in for PostHog EU (issue #259), for a local stack or a local production build. Load
// it into web with `node --import`; with SHOKO_FAKE_POSTHOG_FILE set, every request web makes
// to https://eu.i.posthog.com is answered here instead of sent, and written to that file as one
// JSON line: the URL, the headers and the decoded events, exactly as PostHog would get them.
// Without the variable it does nothing. It refuses a web whose public URL is not localhost.
//
//   SHOKO_FAKE_POSTHOG_FILE=/tmp/posthog.jsonl POSTHOG_PROJECT_KEY=phc_localtest0000 \
//     NODE_OPTIONS=--import=file://$PWD/apps/web/scripts/fake-posthog.mjs pnpm stack up
//
// A file URL, as the stack loads its fake clock: given as a plain path inside the repository,
// `next dev` reloads every page in a loop (journey test of PR #274; the same file as a file URL,
// or a copy outside the repository, does not).
import { appendFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const file = process.env.SHOKO_FAKE_POSTHOG_FILE;
const HOST = "https://eu.i.posthog.com/";

const publicUrl = process.env.WEB_PUBLIC_URL;
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(publicUrl ?? "");
// Tools that start web (pnpm, the stack) run with it too and have no public URL of their own.
if (file && (publicUrl ? !local : process.env.NODE_ENV === "production")) {
  throw new Error("fake-posthog.mjs is for a web on localhost only.");
}

if (file && /--import[= ](?!file:)\S*fake-posthog\.mjs/.test(process.env.NODE_OPTIONS ?? "")) {
  throw new Error(
    "Load fake-posthog.mjs as a file URL: NODE_OPTIONS=--import=file://$PWD/apps/web/scripts/fake-posthog.mjs",
  );
}

function decode(body, url) {
  let bytes = Buffer.from(body ?? "");
  if (new URL(url).searchParams.get("compression") === "base64") {
    bytes = Buffer.from(new URLSearchParams(bytes.toString("utf8")).get("data") ?? "", "base64");
  }
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return bytes.toString("utf8");
  }
}

if (file && !globalThis.__shokoFakePostHog) {
  globalThis.__shokoFakePostHog = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : (input.url ?? String(input));
    if (!url.startsWith(HOST)) return realFetch(input, init);
    const payload = decode(init.body instanceof Uint8Array ? init.body : (init.body ?? ""), url);
    appendFileSync(
      file,
      `${JSON.stringify({
        at: new Date().toISOString(),
        url,
        method: init.method ?? "GET",
        headers: Object.fromEntries(new Headers(init.headers)),
        payload,
      })}\n`,
    );
    return new Response(JSON.stringify({ status: 1 }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Set-Cookie": "fake_posthog=1; Path=/" },
    });
  };
}
