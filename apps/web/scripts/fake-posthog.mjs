// A stand-in for PostHog EU (issue #259), for a local stack or a local production build. Load
// it into web with `node --import`: every request web makes to https://eu.i.posthog.com is
// answered here instead of sent, and written as one JSON line (the URL, the headers and the
// decoded body, exactly as PostHog would get them) to a fresh file in the system's temporary
// directory, whose path it prints, or to SHOKO_FAKE_POSTHOG_FILE when that is set. It refuses
// a web whose public URL is not localhost.
//
//   POSTHOG_PROJECT_KEY=phc_localtest0000 \
//     NODE_OPTIONS=--import=$PWD/apps/web/scripts/fake-posthog.mjs pnpm stack up
//
// Keep the file out of the repository and out of agent scratch folders: with it under the
// session scratchpad, `next dev` reloaded every page in a loop (journey test of PR #274); under
// the temporary directory it does not.
import { appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const HOST = "https://eu.i.posthog.com/";

const publicUrl = process.env.WEB_PUBLIC_URL;
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(publicUrl ?? "");
// Tools that start web (pnpm, the stack) run with it too and have no public URL of their own.
if (publicUrl ? !local : process.env.NODE_ENV === "production") {
  throw new Error("fake-posthog.mjs is for a web on localhost only.");
}

// The first process to load it (pnpm, for `pnpm stack up`) names the file; the processes it
// starts inherit the name, so one run writes one file.
if (!process.env.SHOKO_FAKE_POSTHOG_FILE) {
  process.env.SHOKO_FAKE_POSTHOG_FILE = join(tmpdir(), `shoko-fake-posthog-${Date.now()}.jsonl`);
  console.error(`fake PostHog: events go to ${process.env.SHOKO_FAKE_POSTHOG_FILE}`);
}
const file = process.env.SHOKO_FAKE_POSTHOG_FILE;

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

if (!globalThis.__shokoFakePostHog) {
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
