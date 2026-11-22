# turbopuffer and embeddings: research for Shoko

Date: 2026-11-21 (tests ran 2026-11-22 UTC). SDK tested: `@turbopuffer/turbopuffer` 2.14.0, region `gcp-us-east4`.

Evidence tags: **[T]** verified by test against the live API, **[D]** from docs (URL given), **[I]** inferred.

## 0. Headline: pricing vs the $20/month budget

**turbopuffer has a monthly minimum, but it fits: Launch plan = $16/month minimum usage [D].** Real usage for ~1 GB indexed is well under $1/month, so an idle account bills the full **$16/month** (the minimum, not usage). That leaves **about $4/month** of the $20 cap for everything else (Cloud Run, Secret Manager, embeddings, domain, etc.). The $30 launch budget is not threatened by turbopuffer itself, but one month of minimum ($16) eats over half of it.

- The Scale plan ($256/month) and Enterprise (>= $4,096/month) are irrelevant. Do not click anything that upgrades.
- There is no free tier [D]. Sources: https://turbopuffer.com/pricing and the changelog https://turbopuffer.com/docs-md/pricing-log.md (Launch minimum was cut from $64 to $16 in June 2026; older third-party pages still show $64).
- **I could not determine this account's actual plan from the API [T/I].** The SDK exposes only namespace operations (list, write, query, metadata, delete); there is no billing, plan, or usage endpoint (checked the SDK 2.14.0 resource types). The key works against all 9 regions I probed (gcp-us-central1/east1/east4/west1, gcp-europe-west1/west3, aws-us-east-1/us-west-2/eu-west-1) and the account holds **zero namespaces** in each [T]. **Action for the owner: open the turbopuffer dashboard billing page and confirm the account is on Launch at $16 (not a legacy $64 minimum).** If it shows $64, the budget is broken ($64 > $20); options then are: contact turbopuffer support to move to the current Launch terms (the changelog says existing Launch users saw the change on the July 1 invoice [D]), or delete the account and re-create it.
- Minimums do not roll over; usage above the minimum is billed at actual usage [D].

### 0.1 Unit prices [D] (https://turbopuffer.com/pricing, calculator maximums, "<=")

| Item | Price | Notes |
|---|---|---|
| Storage | up to $0.33 / GB-month | non-filterable attributes billed at 50% |
| Writes | up to $2.00 / GB | 10 KB minimum billable size per write request; batch discount `min(0.5, max(0, 0.2*(log10(KB)-1)))`, 50% at about 3.2 MB per request; stacks with non-filterable 50% |
| Queries | up to $1.00 / PB queried | **every query is billed at least 1.28 GB queried** (about $1.28 per million queries); plus returned bytes; big-namespace marginal discounts of 80% (32-128 GB) and 96% (>128 GB) |
| Namespaces | not itemized | "Included" in the calculator example; no per-namespace fee shown |
| Vectors | 4 bytes/dimension (f32); f16 = 2 bytes stored, 4 bytes written | so fewer dimensions directly lowers storage and write cost |

### 0.2 Idle cost of ~1 GB indexed (estimate [I] from the [D] unit prices)

Assume 1 GB source text, about 3 KB chunks (about 330k chunks), 768-dim f32 vectors:

- content 1 GB at non-filterable 50% = about 0.5 GB-equivalent; vectors 330k x 768 x 4 B = about 1.0 GB at full rate; metadata attributes (path, ids) a few tens of MB.
- Storage about 1.5 GB-equivalent x $0.33 = **about $0.50/month**. With 512 dims about $0.40; with 256 dims about $0.30.
- Idle queries: $0. So the bill is `max($16, ~$0.5)` = **$16/month**.
- One-time ingest of 1 GB (writes): roughly $1-3 depending on batching [I]. Observation [T]: a write of 3 docs totalling 1,487,626 bytes of content (regex + FTS enabled, non-filterable) reported `billable_logical_bytes_written` = 2,975,217 (about 2x). The 41-row test namespace (about 85 KB of content plus 4-dim vectors) reported 138,224. Whether the 50% non-filterable discount is applied after this number is unclear; budget for the pessimistic case (about $4 per GB ingested).

## 1. Capabilities and exact TypeScript API shapes

All snippets below were run against the live API unless tagged otherwise.

### 1.1 Client, namespaces, write, schema

```ts
import Turbopuffer from '@turbopuffer/turbopuffer';
const tpuf = new Turbopuffer({ apiKey: process.env.TURBOPUFFER_API_KEY!, region: 'gcp-us-east4' }); // [T]
const ns = tpuf.namespace('shoko-prod-<org>-<library>');

await ns.write({
  upsert_rows: [ { id: 'abc#0', path: 'src/a.ts', content: '...', vector: [/*N floats*/] } ],
  distance_metric: 'cosine_distance',
  schema: {
    path:    { type: 'string', glob: true, filterable: true },   // glob:true makes filterable=false unless set explicitly [T]
    content: { type: 'string', regex: true, full_text_search: true, filterable: false },
    vector:  { type: '[512]f32', ann: true },
    start_line: { type: 'uint', filterable: false },
  },
}); // [T]
```

- Namespaces are created implicitly on first write; names `[A-Za-z0-9-_.]{1,128}` [D https://turbopuffer.com/docs/write, https://turbopuffer.com/docs/limits]. Region endpoints: https://turbopuffer.com/docs/regions (note: gcp-us-central1 is "compute-constrained" [D]; I used gcp-us-east4).
- `schema` is optional for strings/ints but required for glob/regex/FTS/vector (vector named `vector` is inferred). Schema changes to `filterable`, `full_text_search`, `regex`, `glob`, `fuzzy` are possible in place via `ns.updateSchema`, queries needing the new index return 409 until built; type changes are impossible [D https://turbopuffer.com/docs/schema].
- Write ops in one request: `upsert_rows`/`upsert_columns`, `patch_rows`, `deletes: [ids]`, `delete_by_filter`, `patch_by_filter`, conditional variants (`upsert_condition` etc.). **`delete_by_filter` is applied first, then patches, then other writes** [D write docs]. Same ID twice in one request is HTTP 400 [D].
- Tested [T]: upsert, `patch_rows` (billed 13 bytes written + a 1.28 GB query), `delete_by_filter` on `doc_id` (1 row deleted, about 1 s latency), `ns.deleteAll()`.
- Metadata: `ns.metadata()` returns `approx_row_count`, `approx_logical_bytes`, `index.status`, schema, `created_at`, `updated_at`, `last_write_at` [T]. `approx_*` read **0 until indexing finishes** (about 25 s for a 1.5 MB namespace) then showed 3 rows / 1,487,626 bytes [T]. The vector ANN index showed `status: "building"` long after, but queries still worked (unindexed data is searched exhaustively [D]).
- Namespace listing: `for await (const ns of tpuf.namespaces({ prefix }))` [T].
- Limits [D https://turbopuffer.com/docs/limits]: document 64 MiB; id 64 bytes; **attribute value 8 MiB** (confirmed: 9 MiB write rejected with "limit is currently 8192 KiB" [T]); **filterable attribute value 4 KiB** (so large text must be `filterable: false`); 1,024 attributes/namespace; dense vectors up to 10,752 dims; unlimited namespaces; 512 MB write request; 10k writes/s and 32 MB/s per namespace; unindexed backlog above 2 GB returns 429; `limit.total` max 10,000; 16 queries per multi-query; 16 concurrent queries per unpinned namespace; full-text query length 8,192; no documented regex or filter-complexity limit.

### 1.2 Filters on string attributes (the central question)

| Need | Supported natively? | Evidence |
|---|---|---|
| Glob on path | **Yes**: `['path','Glob','src/**/*.ts']`, `NotGlob`; needs `glob: true` on the attribute (works on `string` and `[]string`) | [T] 9 matches incl. `src/big.ts` (so `**/` matches zero dirs); `{a,big1*}.md` brace alternation worked [T]; [D https://turbopuffer.com/docs/query]. **Correction 2026-11-22 [T]: `*` also matches `/`**: `*.md` matched `docs/sub/c.md` and `docs/*.md` matched `docs/sub/c.md`; `?` is one character. |
| Case-insensitive glob | **Yes**: `IGlob`, `NotIGlob` | [T] `docs/**` matched `Docs/Guide/...` with IGlob (16) but only 8 with Glob. Glob is case-sensitive. |
| Regex over content | **Yes**: `['content','Regex','pattern']`; needs `regex: true`; Rust-regex-like syntax, **no look-around or backreferences** | [T] lookahead returned `400 ... look-around ... not supported`; [D] |
| Regex over large text | **Yes, up to 8 MiB per attribute** when `filterable: false` | [T] 130 KB and 1.36 MB documents matched `TODO.*fix` and a literal in about 10 ms after indexing |
| Substring / "Contains" | Use `Regex` with a literal (e.g. `ond TOD` matched) | [T]. There is no separate substring operator on plain strings. `ContainsAllTokens`/`ContainsAnyToken`/`ContainsTokenSequence` need `full_text_search` and are token-based, not substring | [D] |
| Fuzzy | `Fuzzy` filter with `fuzzy: true`, edit distance 0-2, min query chars 3*(d+1) | [D] only |
| Exact/range/set | `Eq, NotEq, In, NotIn, Lt/Lte/Gt/Gte, And/Or/Not, Contains*` for arrays | [D]; `Eq`, `Gt`, `And` used in tests [T] |

Behaviours to design around:

1. **`^` and `$` match only at the start/end of the whole attribute**; use `(?m)` for per-line anchors. `^second` found nothing, `(?m)^second TODO` found the doc [T]. `(?i)` works [T].
2. Performance: a trigram index narrows candidates; patterns with no literal substring (e.g. `[a-z]+`) require exhaustive evaluation and run slower [D]. In my tiny test even a literal-free pattern returned fast, but that proves nothing at scale. **Not load-tested [I]**; expect slow grep on multi-GB namespaces for literal-free patterns, and cap with a timeout.
3. `Glob`/`Regex` also executed on attributes **not** configured for them (e.g. `Glob` on `content`, `Regex` on `path`) in my tests, but those queries ran while data was still unindexed (the engine scans the write-ahead log exhaustively). Do not rely on this; declare `glob: true` / `regex: true` [T for behaviour, D for requirement].
4. Setting `glob`/`regex`/`full_text_search` flips `filterable` to false; to also use `Eq`/`Gt`/`Eq null` on `path` you must set `filterable: true` explicitly, otherwise `400 attribute isn't filterable` [T].
5. A regex match tells you the chunk matched, not where. The app must re-run the regex on returned chunk text to get line numbers (see 3.3).
6. Filters apply together with `rank_by` for BM25/ANN (`And` of `Eq` + `Glob` worked with BM25 and ANN) [T].

### 1.3 BM25 full-text

```ts
await ns.query({
  rank_by: ['content', 'BM25', 'parseConfig handler'],
  filters: ['And', [['source','Eq','github'], ['path','Glob','src/**']]],
  limit: 10, include_attributes: ['path','start_line'],
}); // [T]
```

Needs `full_text_search: true` (or object: `tokenizer` default `word_v4`, `stemming`, `remove_stopwords`, `case_sensitive` default false, `k1` 1.2, `b` 0.75, `max_token_length` 39) [D schema docs, T metadata echo]. Multiple FTS fields can be fused with `['Sum', [...]]`/`['Max', ...]` and boosted with `Product` [D]; `last_as_prefix` supports prefix queries [D]. Caveat [I]: default tokenizer is word-based, so `parseConfig` is a single token; camelCase/snake_case sub-word queries will not match unless you add a code-aware preprocessing step (e.g. index an extra identifier-split text field). Not tested.

### 1.4 Vector ANN

`rank_by: ['vector','ANN', queryVector]`, optional filters; `distance_metric` ('cosine_distance' | 'euclidean_squared') set on first write; vector type `[N]f32|[N]f16|[N]i8`, dims fixed at creation [T with 4-dim fake vectors; D]. Results carry `$dist`. Filtered ANN (`Glob` + ANN) worked [T]. Recall@10 documented 90-100% [D limits].

### 1.5 Hybrid

- **A single `Sum` of BM25 and ANN is rejected**: `400 vector queries cannot be used in Sum aggregations` [T].
- Use `ns.multiQuery({ queries: [bm25Query, annQuery], rerank_by: ['RRF'] })` (needs >= 2 subqueries); result is `results[0].rows` with RRF scores in `$dist` (e.g. 0.0164 = 1/61). A plain BM25 query also reports its score in `$dist` (higher is better; there is no `$score`) [T 2026-11-22] [T; D https://turbopuffer.com/docs/query, https://turbopuffer.com/docs/hybrid]. Without `rerank_by`, `results[i].rows` are returned per subquery for client-side fusion [T]. `compute_attributes` lets each subquery compute the other's score for custom fusion [D hybrid docs]. Max 16 subqueries, single consistent snapshot [D].

### 1.6 Pagination and ordering

- `limit` is a number or `{ total, per }`; max total 10,000; `offset` requires an explicit `rank_by` and `limit+offset` under 10,000 [T error: "`offset` requires an explicit `rank_by`"; D].
- **Cursor paging beyond 10k or stable paging: `rank_by: ['id','asc']` with `filters: ['id','Gt', lastId]`** worked [T]. `rank_by: ['path','asc']` also worked on a filterable attribute [T]. Multi-attribute ordering `rank_by: [['path','asc'],['chunk','asc']]` works [T 2026-11-22].
- `include_attributes` default is `id` only; use `true` or a list [D]. `exclude_attributes` exists [D].
- Aggregations: `aggregate_by: { n: ['Count'] }`, with `group_by` (<= 10k groups) [T]. Useful for counts per `source` and for "count of documents". Count is exact at query time but **bills a 1.28 GB query** like any other [T].

### 1.7 Query billing observed [T]

Every query response has `billing.billable_logical_bytes_queried: 1280000000` (the 1.28 GB floor) and a tiny `billable_logical_bytes_returned` (e.g. 203 bytes for 9 path rows). Queries returning chunk content are billed for returned bytes. At $1/PB that is about $0.00000128 per query [I, from D unit price]. Agent traffic is therefore effectively free at launch scale.

### 1.8 Native embedding (not evaluated)

The write docs mention a `native embedding` schema option and `performance.embedding_tokens` [D https://turbopuffer.com/docs/write; SDK types]. I did not find a docs page with prices (the obvious URLs 404) and did not test it. Treat as unknown; revisit only if the embedding vendor choice below becomes a problem.

## 2. Test log (namespaces created and deleted)

Three scratch namespaces named `shoko-research-*` were created in gcp-us-east4 over three script runs (one more than the single namespace allowed: the first run's namespace leaked because I piped output through `head` and the script died before cleanup; I re-ran, and deleted the leftover at the start of the third run). All were deleted; a final prefix listing showed none remaining [T]. No other namespace existed or was touched. Scripts: `/tmp/claude-1000/-home-data-repos-github-com-krmrn42/14f8e74a-598b-4b06-b08f-7499ac7fa124/scratchpad/tpuf/t1.mjs`, `t2.mjs`. The API key was never printed or written.

## 3. Recommended data model

### 3.1 Namespace per library (recommended)

- **One namespace per library: `shoko-{env}-{orgId}-{libraryId}`** (128-char limit, `[A-Za-z0-9-_.]`).
- Why [I, supported by D/T]: no per-namespace fee is listed and namespaces are unlimited; whole-library delete is one call (`deleteAll`, [T]); per-library `metadata()` gives stored bytes and row count for usage billing (3.6); tenant isolation by construction (an agent token can only ever be pointed at the namespaces of its org, instead of relying on a filter you must never forget); library reindex or schema change does not affect others. Cost of the alternative (shared namespace + `library_id` filter) is bigger query scans and a risk of cross-tenant leaks.
- Downside: `list-libraries` is served by Shoko's own DB, not turbopuffer; a query across several libraries is N parallel queries (fine; 16 concurrent per namespace, no cross-namespace limit).
- Pick one region near the Cloud Run region (cross-cloud traffic is 1-10 ms vs under 1 ms in-region [D regions]); `gcp-us-east4` or `gcp-europe-west1` for example.

### 3.2 Chunking and attributes

One row per **chunk**, non-overlapping and line-aligned, so that a document can be reassembled by concatenation and grep line numbers are exact:

| Attribute | Type / schema | Notes |
|---|---|---|
| `id` | string <= 64 bytes | `${sha1(docKey).slice(0,16)}#${chunkIdx}`; deterministic so re-upserts overwrite |
| `doc_id` | string, filterable | stable source id (blob sha path, Confluence page id, ...) |
| `path` | string, `glob: true, filterable: true` | repo path, or `space/ancestor/title` for wikis, so glob works everywhere |
| `title` | string, filterable false (optionally FTS with Product boost) | |
| `url` | string, `filterable: false` | 50% discount |
| `chunk` | uint, filterable | chunk index; chunk 0 marks "first chunk of document" |
| `start_line`, `end_line` | uint, filterable true | needed for line-range reads; leave filterable (small) |
| `content` | string, `regex: true, full_text_search: true, filterable: false` | about 1.5-3 KB per chunk; the 4 KiB filterable limit does not apply because `filterable:false` [T: 1.3 MB value accepted] |
| `source` | string, filterable | github / confluence / jira / notion / linear |
| `updated_at` | datetime, filterable | source modified time |
| `content_hash` | string, filterable false | skip unchanged docs on resync |
| `vector` | `[512]f32` (or chosen dims), `ann: true` | cosine |

Chunking policy [I]: code = by lines (about 40-60 lines or about 2 KB) breaking at blank lines or top-level declarations when possible; prose (Confluence/Notion/Jira/Linear markdown) = by heading section, then paragraph groups to about 2-3 KB. Prepend `path` and `title` to the text that is **embedded** (not stored) so semantic search knows context. Give each non-text object a "document" form: a Jira issue = description + comments as one pseudo-file `PROJ/PROJ-123.md`. One-chunk-per-row beats one-row-per-document because BM25/ANN scoring and the 4 KiB filterable limit prefer small units, and 8 MiB per attribute is a ceiling not a goal.

### 3.3 Tool implementations

```mermaid
flowchart LR
  Agent[AI agent] -->|MCP HTTP| Srv[Shoko MCP server]
  Srv -->|glob / grep / keyword / semantic / read| TP[(turbopuffer namespace per library)]
  Srv -->|embed query| Emb[Embedding API]
  Srv -->|list-libraries| DB[(Shoko DB)]
```

- **glob(pattern, ci?)**: `filters: ['And', [['chunk','Eq',0], ['path', ci ? 'IGlob':'Glob', pattern]]]`, `rank_by: ['path','asc']`, `include_attributes: ['path','url','source']`, `limit` up to 10,000, cursor with `['path','Gt', lastPath]` combined into the And. The `chunk Eq 0` clause returns one row per document [T for Glob/IGlob; chunk filter [I]]. (If you want chunk-0 to be missing safe, store a separate `is_head` bool.)
- **grep(regex, optional pathGlob, context lines)**: query `filters: ['And', [['content','Regex', rx], ['path','Glob', g]]]` (drop the glob clause if absent), `include_attributes: ['path','content','start_line']`, `rank_by: ['id','asc']` plus id cursor. For each returned chunk re-run the regex in the app (use `(?m)` semantics; JS `RegExp` with `m` flag, or RE2 via `re2` npm for linear time and the same no-lookaround rule) to compute `start_line + lineIndexInChunk`, and emit context lines. Prefix patterns with `(?m)` when the user used `^`/`$`. Caveats: multi-line patterns spanning chunk borders will miss; patterns with no literal are slow; validate patterns against the Rust-regex subset (reject look-around/backrefs with a clear error) [T for engine behaviour].
- **keyword(query, filters)**: BM25 as in 1.3; return `path`, `start_line`, a snippet from `content`.
- **semantic(query, filters)**: embed the query with the same model/dims, `rank_by: ['vector','ANN', q]` with the same filters; optional **hybrid** = `multiQuery` with BM25 + ANN and `rerank_by: ['RRF']` [T].
- **read-document(path, from_line, to_line)**: `filters: ['And', [['path','Eq',path], ['end_line','Gte',from], ['start_line','Lte',to]]]`, `rank_by: ['chunk','asc']`, `include_attributes: ['content','start_line','end_line']`; join chunks, then slice lines in the app. Requires `filterable:true` on `path` (see 1.2 point 4) and on `start_line`/`end_line`. Same query by `doc_id` also works. Cost: 1.28 GB queried floor per call, which is negligible [T]. Alternative: also keep whole documents in GCS and serve reads from there, avoiding reassembly; not recommended before it is needed since it duplicates bytes [I].
- **list-libraries**: from Shoko's DB; `metadata()` for stats.

### 3.4 Incremental updates and deletes

Keep a manifest table in Shoko's DB: `(library, doc_id) -> content_hash, chunk_count`. Then:

- **Changed doc**: in **one `write`**: `delete_by_filter: ['doc_id','Eq',id]` plus `upsert_rows: newChunks`. By the documented order (`delete_by_filter` first, then other writes) this replaces the doc in one commit [D; I did test `delete_by_filter` alone and the upsert path separately, not the combination, so test it in the first integration test]. Cheaper alternative: upsert chunks with deterministic ids and `deletes` for stale chunk ids (`chunk >= newCount`) taken from the manifest, avoiding the 1.28 GB query billed by every filter-based delete (negligible in $, but about 1 s latency [T]).
- **Removed doc**: `delete_by_filter: ['doc_id','Eq',id]` (<= 5M rows per call, `rows_remaining` for more [D]) or `deletes: [ids]` from the manifest.
- **Batch**: send hundreds of docs per request; each write is billed at least 10 KB and discounts increase with batch size up to about 3.2 MB [D]. Sync in 1-5 MB requests.
- **Skip unchanged**: compare `content_hash` in the manifest before embedding (embedding is the expensive part).
- **Delete a whole library**: `await tpuf.namespace(name).deleteAll()` [T, returned `{status:'OK'}`, namespace vanished from the listing]. Then delete the manifest rows.
- **Full resync detection of vanished docs**: diff manifest vs source listing; do not scan turbopuffer.
- **Backpressure**: initial loads of many GB may hit the 2 GB unindexed backlog 429; write in modest batches and retry with backoff [D limits].

### 3.5 Pre-launch limits to respect

Do not enable sharding (default 1 shard is fine; it can only be set at first write [D]). Do not enable pinning (billed per GB-hour with a 128 GB minimum, which would blow the budget [D pricing log]). Do not enable late-interaction vectors or multiple vector columns (extra billing [D pricing log]).

### 3.6 Measuring usage per library (for "GB of updates per day" and stored GB)

| What | Cheapest source | Evidence |
|---|---|---|
| **Ingested bytes** | Our own ingest worker: sum `Buffer.byteLength(content)` (plus attribute strings) of changed docs, increment a per-library per-UTC-day counter in Shoko's DB. This is the customer-facing, vendor-independent number. | [I] |
| **turbopuffer's view of bytes written** | `response.billing.billable_logical_bytes_written` on every `write()`; store it next to the counter for reconciliation against the invoice. It differed from raw bytes by about 2x for FTS+regex content in my test | [T] |
| **Stored bytes** | `ns.metadata()` -> `approx_logical_bytes`, `approx_row_count` (one cheap call per library per day, e.g. from a scheduled job). It lags by indexing delay and reads 0 until indexed | [T] |
| Per-query cost | `response.billing.*` is returned per query; flat 1.28 GB floor, so do not meter queries | [T] |

Because we also gate the customer on stored GB, prefer our own counter for source bytes (what the customer understands) and use `approx_logical_bytes` as a sanity check (it includes vector bytes, so it exceeds source size by 1-2x).

## 4. Embeddings

Prices are per 1M input tokens. "1 GB of source text" assumes about 4 chars/token, so about **250M tokens/GB for prose and about 300M for code** [I]. Cost columns use 275M as a blended figure.

| Option | $/1M tokens | Dims | Context | Free tier / rate limits | Cost per GB (275M tokens) | Source |
|---|---|---|---|---|---|---|
| **Voyage voyage-4-lite** | $0.02 | 1024 default; 256/512/2048 | 32k | **first 200M tokens free**; Tier 1 needs a payment method: 16M TPM, 2,000 RPM | **about $1.50 for the first GB (75M paid tokens), about $5.50 thereafter** | [D https://docs.voyageai.com/docs/pricing, /embeddings, /rate-limits] |
| Voyage voyage-4 | $0.06 | same | 32k | 200M free; 8M TPM | about $4.50 first GB, about $16.50 thereafter | same |
| Voyage voyage-code-3 | $0.18 (voyage-code-4 price not retrieved) | 256-2048 | | 200M free listed (conflicting note on the page) | about $50 | same |
| OpenAI text-embedding-3-small | $0.02 (batch supported at a discount; separate batch price not shown) | 1536 (dimension truncation parameter from memory, not re-verified) | 8k (memory) | Free tier 100 RPM / 40k TPM; Build tier 1M TPM, 5,000 RPM | about $5.50 | [D https://developers.openai.com/api/docs/models/text-embedding-3-small] |
| Gemini gemini-embedding-001 (Vertex or Gemini API) | $0.15 (batch $0.075) | up to 3072, MRL (768/1536/3072 recommended); you must normalize truncated vectors | 2,048 tokens | Gemini API has a free tier (no batch free tier); Vertex quotas page not retrieved | about $41 online / about $21 batch | [D https://aistudio.google.com/docs/pricing, https://aistudio.google.com/docs/embeddings, https://docs.cloud.google.com/vertex-ai/generative-ai/docs/embeddings/get-text-embeddings; Vertex price from third-party listings, not Google's page] |
| Gemini gemini-embedding-2 | text $0.20 (batch $0.10) | 128-3072, auto-normalizes | 8,192 | free tier on Gemini API | about $55 / about $27.50 batch | aistudio pricing and embeddings pages |
| Vertex text-embedding-005 | not retrieved | 768 | 2,048 | | | Vertex docs say gemini-embedding-001 replaces it |
| Cloudflare Workers AI bge-small-en-v1.5 | $0.020 | 384 | 512 (memory) | 10,000 neurons/day free (about 5.4M tokens/day for bge-small); paid plan needed above | about $5.50 | [D https://developers.cloudflare.com/workers-ai/platform/pricing/] |
| Cloudflare bge-m3 / qwen3-embedding-0.6b | $0.012 | 1024 | | same | about $3.30 | same |
| Cloudflare embeddinggemma-2 | $0.0017 | n/a on page | | same | about $0.50 | same (model not evaluated for quality) |
| Self-hosted small model on Cloud Run (CPU, scale to zero) | no per-token fee | model-dependent (e.g. 384) | | Cloud Run free tier covers some CPU-seconds | **[I] about $0.5-2/GB of compute at best but worse quality on code, cold starts of tens of seconds, container and ops burden, no GPU quota assumed** | not measured |

Quality for mixed code+prose [I, no benchmark was run and the Voyage page gives no numbers]: Voyage 4-series and Gemini embedding 001/2 are the strongest candidates on general plus code retrieval; small English models (bge-small, MiniLM) are noticeably weaker on code. Gemini embedding 001 explicitly supports a `CODE_RETRIEVAL_QUERY` task type (query side only; documents use `RETRIEVAL_DOCUMENT`) [D]. Treat a 100-query retrieval eval on Shoko's own repos as the arbiter before ingesting customer data.

**Do smaller dimensions reduce turbopuffer cost? Yes.** Vectors are 4 bytes per dimension and billed at the full (filterable) rate for storage and writes [D pricing]; 512 dims instead of 1024 halves vector bytes (about $0.15/GB-month and about $0.5/GB of writes at your scale). It does not reduce the 1.28 GB query floor or the $16 minimum. Voyage and Gemini both support Matryoshka-style dimension reduction [D]; quality loss is usually small at 512 [I]. f16 vectors halve storage but not writes [D].

### Recommendation

**Voyage `voyage-4-lite` at 512 dimensions** (output_dimension option [D]) via the REST API from Cloud Run (store the key in Secret Manager):

- Cost: **$0.02/1M tokens; the first 200M tokens are free** (about 0.7 GB of text), so the first GB costs about $1.50 and later GB about $5.50, well inside the $30 launch budget and not a monthly cost while idle (query embeddings are tiny: a few tokens per search).
- 32k context means no truncation concerns for a 2-3 KB chunk; Voyage states that 4-series embeddings are mutually compatible [D], so a query-side upgrade to `voyage-4` later may work without re-embedding documents; I did not verify retrieval quality of mixed pairs.
- Trade-off: a non-GCP vendor and a payment method on file for Tier 1. **If you want GCP-only (ADC auth, no new vendor)**, use Vertex `gemini-embedding-001` with `output_dimensionality: 768` and the batch API (about $21/GB, which exhausts most of the $30 launch budget after one GB, so only if the free tier covers dev work) or accept about $41/GB online. Cheapest hedge: OpenAI `text-embedding-3-small` at $0.02, no free allowance but equal price.
- Embedding stays outside the turbopuffer bill, so it only matters at ingest and at query time.

## 5. Decisions recommended

1. Stay on the **Launch plan; budget $16/month** fixed; confirm in the dashboard that the minimum is $16, not $64; never enable pinning, sharding, multi-vector, or late-interaction.
2. **One namespace per library**, named `shoko-{env}-{org}-{library}`, region near Cloud Run (not gcp-us-central1).
3. Row per ~2-3 KB line-aligned **chunk**; `content` = `regex + full_text_search + filterable:false`; `path` = `glob + filterable:true`; keep `start_line/end_line/chunk/doc_id/source/updated_at` filterable.
4. Tools: glob = Glob/IGlob on `path` with `chunk Eq 0`; grep = `Regex` filter then app-side regex for line numbers using `(?m)`; keyword = BM25; semantic = ANN; hybrid = `multiQuery` + `rerank_by:['RRF']`; read = chunks by path ordered by `chunk`, sliced in app.
5. Document replace = `delete_by_filter(doc_id)` + upserts in the same write; keep a manifest in Shoko's DB (hash, chunk count) to skip unchanged docs and avoid scanning turbopuffer.
6. Library delete = `deleteAll()`.
7. Embeddings: **voyage-4-lite, 512 dims**, fallback OpenAI text-embedding-3-small; run a small retrieval eval before committing.
8. Usage metering: own per-library per-day byte counters at ingest, reconciled with `billing.billable_logical_bytes_written` and a daily `metadata().approx_logical_bytes`.

## 6. Open risks

- **Plan/minimum unverified for this account** (no API for it). If the dashboard shows $64, the $20/month cap is broken.
- The $16 minimum alone is 80% of the monthly budget; any other recurring cost (Cloud Run min instances, Cloud SQL, load balancer) must fit in about $4/month. Use scale-to-zero everywhere and Firestore/free-tier-class storage for the manifest.
- Written-bytes billing looked about 2x the raw content bytes in one test; real ingest cost could be higher than my estimate. Re-measure with the first real repo.
- Regex scalability is documented but not load-tested; literal-free patterns on multi-GB namespaces may be slow or time out. Add per-query timeouts and require a path glob or a literal for big libraries.
- `^`/`$` semantics, no look-around, no multiline-spanning matches across chunk boundaries: agents expecting ripgrep behaviour will hit edge cases.
- Default BM25 tokenizer will not split `camelCase`/`snake_case`; keyword search on partial identifiers may disappoint; Regex fills the gap.
- Atomicity of "delete_by_filter + upsert in one request" is documented, not tested here. **Update 2026-11-22 [T]:** a write with `delete_by_filter: doc_id = d` (matching every old row) plus an upsert of `d:0` left exactly the new `d:0`, so the filter delete runs before the upserts in one request. Whether a concurrent reader can see an intermediate state was not observable; Shoko's replace deletes only `chunk >= new count`, which is safe either way.
- Gemini and Voyage prices/free tiers change; Vertex embedding price for gemini-embedding-001 was only confirmed via third-party listings, and Voyage code-4 price was not retrieved.
- Vendor risk: turbopuffer's pricing changed three times in 2026 [D pricing log]; keep the index rebuildable from source (the manifest design does this) and the embedding model pinned and recorded per library.
- gcp-us-central1 is compute-constrained [D]; some regions may lack capacity at launch.

## 7. Measured during the search build (2026-11-22)

All [T], SDK `@turbopuffer/turbopuffer` 2.14.0, region **gcp-us-central1** (D12; no capacity errors), from `packages/search/test/live.test.ts`:

- **Fixture:** 26 documents, 18,449 bytes of text, 31 chunk rows (512-dim f32 vectors). The indexing write carried 18,334 content bytes and was billed **106,523 `billable_logical_bytes_written`** (about 5.8x raw). Vectors alone are 31 x 2,048 B = 63,488 B, so content plus attributes was about 43 KB, consistent with the ~2x for regex+FTS text in section 0.2. With ~600-byte average chunks, vectors dominate written bytes; at the ~1.5 KB chunks real documents produce, expect about 3-4x raw [I]. Single-document updates were billed about 2.3 KB each.
- **Latency from the dev machine to gcp-us-central1:** whole-fixture index 0.93 s (one Voyage call + one write); glob 72 ms; grep 88-92 ms (including the app-side regex worker); keyword 69 ms; read 67-187 ms; semantic and hybrid about 0.2 s including the Voyage query embedding; delete one document 0.72 s.
- **Voyage without a payment method is capped at 3 requests and 10K tokens per minute** (429 body: "You have not yet added your payment method ... reduced rate limits of 3 RPM and 10K TPM"). The rate-limit page's 2,000 RPM / 16M TPM figures apply only after a payment method is added. At 10K TPM, ingest is about 30 KB of text per minute and query-time semantic search fails after the third query in a minute (hybrid then falls back to keyword). **Owner action: add a payment method in the Voyage dashboard** (the free token allowance still applies).

