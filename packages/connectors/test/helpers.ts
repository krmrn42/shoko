import { gzipSync } from "node:zlib";
import type { ConnectorContext } from "../src/index";

export interface Call {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

type Handler = (call: Call) => Response | Promise<Response> | undefined;

/**
 * A recorded-HTTP stand-in for `fetch`: routes are tried in order; the first that returns a
 * Response answers. Unmatched requests fail the test loudly.
 */
export function mockFetch(...routes: Handler[]) {
  const calls: Call[] = [];
  const fetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const headers = Object.fromEntries(
      Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [
        k.toLowerCase(),
        v,
      ]),
    );
    let body: unknown = init?.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        /* keep the string */
      }
    }
    const call = { method: init?.method ?? "GET", url, headers, body };
    calls.push(call);
    for (const route of routes) {
      const res = await route(call);
      if (res) return res;
    }
    throw new Error(`unexpected request ${call.method} ${url.href}`);
  };
  return { fetch, calls };
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

/** Route helper: match method + path (string = exact pathname, RegExp = test on path+query). */
export function on(
  method: string,
  path: string | RegExp,
  reply: (call: Call) => Response | Promise<Response>,
): Handler {
  return (call) => {
    if (call.method !== method) return undefined;
    const target = call.url.pathname + call.url.search;
    const match = typeof path === "string" ? call.url.pathname === path : path.test(target);
    return match ? reply(call) : undefined;
  };
}

/** Instant sleeps, recorded. */
export function fakeSleep() {
  const waits: number[] = [];
  return {
    waits,
    sleep: async (ms: number) => {
      waits.push(ms);
    },
  };
}

export function ctx(
  config: Record<string, unknown>,
  credential: string | null = "secret-token",
): ConnectorContext {
  return { config, credential };
}

export async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

// ---------------------------------------------------------------------------
// A tiny tar writer, enough to stand in for a GitHub tarball.
// ---------------------------------------------------------------------------

function header(name: string, size: number, type: string): Buffer {
  const h = Buffer.alloc(512, 0);
  h.write(name.slice(0, 100), 0, "utf8");
  h.write("0000644\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(size.toString(8).padStart(11, "0") + "\0", 124);
  h.write("00000000000\0", 136);
  h.write(type, 156);
  h.write("ustar\0", 257);
  h.write("00", 263);
  h.fill(" ", 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}

function pad(data: Buffer): Buffer {
  const rest = data.length % 512;
  return rest ? Buffer.concat([data, Buffer.alloc(512 - rest)]) : data;
}

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let len = body.length + 1;
  while (String(len).length + body.length !== len) len = String(len).length + body.length;
  return `${len}${body}`;
}

export function makeTarGz(
  entries: Array<{ path: string; data?: string | Buffer; type?: "file" | "dir" | "symlink" }>,
  commit = "c".repeat(40),
): Buffer {
  const parts: Buffer[] = [];
  const global = Buffer.from(paxRecord("comment", commit));
  parts.push(header("pax_global_header", global.length, "g"), pad(global));
  for (const e of entries) {
    const data = Buffer.from(e.data ?? "");
    if (e.path.length > 100) {
      const pax = Buffer.from(paxRecord("path", e.path));
      parts.push(header("PaxHeader", pax.length, "x"), pad(pax));
    }
    const type = e.type === "dir" ? "5" : e.type === "symlink" ? "2" : "0";
    parts.push(header(e.path, e.type === "file" || !e.type ? data.length : 0, type));
    if (type === "0") parts.push(pad(data));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}
