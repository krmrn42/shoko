import type {
  Connector,
  ConnectorContext,
  FetchResult,
  SourceDocument,
  SourceDocumentRef,
} from "@shoko/connectors";

/**
 * Fetch many documents: the connector's own batch fetch when it has one, otherwise
 * `fetch` per document with bounded concurrency. Results arrive as they complete.
 */
export function fetchAll(
  connector: Connector,
  ctx: ConnectorContext,
  refs: SourceDocumentRef[],
  concurrency: number,
): AsyncIterable<FetchResult> {
  if (connector.fetchMany) return connector.fetchMany(ctx, refs);
  return fetchConcurrently(connector, ctx, refs, concurrency);
}

type Settled =
  | { ok: true; ref: SourceDocumentRef; document: SourceDocument | null; token: object }
  | { ok: false; error: unknown; token: object };

async function* fetchConcurrently(
  connector: Connector,
  ctx: ConnectorContext,
  refs: SourceDocumentRef[],
  concurrency: number,
): AsyncGenerator<FetchResult> {
  const running = new Map<object, Promise<Settled>>();
  let next = 0;
  const launch = () => {
    const ref = refs[next++]!;
    const token = {};
    // Every promise settles to a value, so in-flight requests abandoned after an error or
    // an early stop never become unhandled rejections.
    const p = connector.fetch(ctx, ref).then(
      (document): Settled => ({ ok: true, ref, document, token }),
      (error: unknown): Settled => ({ ok: false, error, token }),
    );
    running.set(token, p);
  };
  while (running.size < concurrency && next < refs.length) launch();
  while (running.size > 0) {
    const settled = await Promise.race(running.values());
    running.delete(settled.token);
    if (!settled.ok) throw settled.error;
    if (next < refs.length) launch();
    yield { ref: settled.ref, document: settled.document };
  }
}
