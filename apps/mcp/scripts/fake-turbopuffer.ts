/**
 * A local stand-in for turbopuffer's HTTP API, for scripts/e2e-local.sh when no
 * TURBOPUFFER_API_KEY is given (offline mode). It serves the in-memory turbopuffer from
 * @shoko/search/testing, which enforces the same schema rules as the real service, over the
 * routes the official SDK calls. Point the services at it with
 *   TURBOPUFFER_BASE_URL=http://127.0.0.1:<port>/{region}  TURBOPUFFER_API_KEY=offline
 * (the SDK substitutes {region}). Development only: it has no authentication.
 *
 *   PORT=3193 pnpm --filter @shoko/mcp exec tsx scripts/fake-turbopuffer.ts
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createMemoryTurbopuffer, FakeTurbopufferError } from "@shoko/search/testing";
import type { TpufNamespace } from "@shoko/search";

type WriteParams = Parameters<TpufNamespace["write"]>[0];
type QueryParams = Parameters<TpufNamespace["query"]>[0];
type MultiQueryParams = Parameters<TpufNamespace["multiQuery"]>[0];

const tp = createMemoryTurbopuffer();
const port = Number(process.env.PORT ?? 3193);

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function send(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  // /<region>/v2/namespaces/<ns>[/<op>]
  const parts = url.pathname.split("/").filter(Boolean).slice(1);
  const [version, kind, rawName, op] = parts;
  if (kind !== "namespaces") return send(res, 404, { error: "not found" });
  if (!rawName && req.method === "GET" && version === "v1") {
    const prefix = url.searchParams.get("prefix") ?? undefined;
    const namespaces: Array<{ id: string }> = [];
    for await (const ns of tp.namespaces!({ prefix })) namespaces.push(ns);
    return send(res, 200, { namespaces, next_cursor: null });
  }
  const ns = tp.namespace(decodeURIComponent(rawName ?? ""));
  if (req.method === "POST" && !op)
    return send(res, 200, await ns.write((await body(req)) as WriteParams));
  if (req.method === "POST" && op === "query") {
    const params = await body(req);
    return url.searchParams.get("stainless_overload") === "multiQuery"
      ? send(res, 200, await ns.multiQuery(params as MultiQueryParams))
      : send(res, 200, await ns.query(params as QueryParams));
  }
  if (req.method === "GET" && op === "metadata") return send(res, 200, await ns.metadata());
  if (req.method === "DELETE" && !op) return send(res, 200, await ns.deleteAll());
  return send(res, 404, { error: `unsupported ${req.method} ${url.pathname}` });
}

createServer((req, res) => {
  route(req, res).catch((error: unknown) => {
    const status = error instanceof FakeTurbopufferError ? error.status : 500;
    send(res, status, { status: "error", error: (error as Error).message });
  });
}).listen(port, process.env.HOST ?? "127.0.0.1", () => {
  console.log(JSON.stringify({ message: "fake turbopuffer listening", port }));
});
