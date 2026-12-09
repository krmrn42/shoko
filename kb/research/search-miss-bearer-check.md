# Why hybrid search does not show the MCP bearer check (scenario 2 of #450)

Measured 2026-12-09 for #520 (part of #506), in production through the Shoko MCP tools only (`search`, `list_libraries`), the way a customer's agent reads. The code was read read-only at `origin/main` `13390f4`. Library: `krmrn42/shoko`, id `937bdc9b-db33-4a7a-a858-6a38ed324fd0`, 820 documents, `last_synced_at` 2026-12-08T20:40:32Z (`list_libraries`, 2026-12-09).

Labels: **[M]** measured, a tool call below; **[C]** computed from measured ranks and a documented formula; **[I]** inferred, not measured.

## Answer in three lines

1. **Ranking.** The chunk with `app.post("/mcp"` is found by the semantic side (rank 6 of the question, rank 1 to 3 of rewordings) and missed by the keyword side (not in the top 50). The hybrid fusion (RRF, `rank_constant` 60, equal weights) then treats a chunk that only one side finds as worth at most 1/61, so it loses to every chunk both sides list and to the top 5 of each side: it falls out of the top 10 although `semantic` mode alone shows it at rank 6.
2. **Excerpt.** The rank-4 hit holds `function unauthorized(` and showed the GET/DELETE comment, because `pickSnippet` counts the query's stop words as substrings (`the`, `an`, `does`) and the first line with the most hits wins. No line of `unauthorized` shares a word with the question ("refuse", "anonymous"), so it cannot win.
3. **Wording.** Both defects show with the question's words and mostly disappear with the code's words ("unauthorized", "bearer", "401"): then both chunks are in the top 3 of `hybrid`.

## What the question hits, per mode [M]

Query Q0 = `Where does the MCP server refuse an anonymous request?` (library `krmrn42/shoko`). "post" = the chunk holding `app.post("/mcp"` (printed range `apps/mcp/src/app.ts:182-222`; it also holds the Origin check and the `verifyBearer` call; `main` has the same code 6 lines later, `app.post` at `:201`). "unauth" = the chunk holding `function unauthorized(` (printed range `apps/mcp/src/app.ts:223-263`; it also holds the GET/DELETE comment and `app.all`). The 401 and `WWW-Authenticate` code is at indexed lines 237-252.

| Query | Mode (limit) | post `:182-222` | unauth `:223-263` |
|---|---|---|---|
| Q0 | keyword (50) | not in top 50 | not in top 50 |
| Q0 | semantic (50) | **6** | **1** |
| Q0 | hybrid (50) | 26 | 22 |
| Q0 | hybrid (10) | not in top 10 | 4 |
| Q0 | keyword (10), `glob` `apps/mcp/src/**` | 6 of the 7 chunks of that folder | 2 of 7 |
| Q0 | hybrid (10), same `glob` | 4 of 7 | 1 of 7 |
| R1 | keyword (30) | not in top 30 | 3 |
| R1 | semantic (30) | 3 | 1 |
| R1 | hybrid (30) | 25 | 2 |
| R1 | hybrid (10) | 10 | 2 |
| R2 | keyword (30) | 10 | 4 |
| R2 | semantic (30) | 1 | 3 |
| R2 | hybrid (30) | 2 | 1 |

R1 = `where does the MCP endpoint return 401 without a bearer token`. R2 = `missing bearer token returns unauthorized in POST /mcp handler`.

Calls: `search(query=…, library="krmrn42/shoko", mode=…, limit=…)`, once per row, 2026-12-09. Not measured: the keyword rank of a chunk beyond the limit of the call; the tool prints no scores (`$dist` is not shown), so every score below is computed.

Two things in the table are not obvious:

- **A hybrid rank depends on `limit`.** The post chunk is 10 of 10 for R1 at `limit` 10 and 25 of 30 at `limit` 30, because the depth taken from each side is `max(2 x limit, 20)` (`packages/search/src/search-service.ts:479-488`): a deeper list adds chunks that both sides hold, and those outrank it. An agent that asks for more hits sees the chunk drop, not rise.
- **Keyword mode is not an empty miss for Q0**: scoped to `apps/mcp/src/**` it returns all 7 chunks, so the question's words (`the`, `mcp`, `request`) do match something; the post chunk only has `the` and `mcp` and no content word of the question ("refuse", "anonymous", "server"; counted with `grep -ow` on `app.ts` at `13390f4`, lines 188-228).

## Why hybrid puts the post chunk outside the top 10 [C]

turbopuffer's documentation: "The RRF score for each row is reported in the `$dist` field. It is calculated as the sum of `weight / (rank_constant + rank)` across all subquery results", rank starts at 1, "`rank_constant` ... defaults to 60", weights default to 1 (https://turbopuffer.com/docs/query.md, section "Reciprocal rank fusion", read 2026-12-09). `search-service.ts` passes `rerank_by: ["RRF"]` with no options, so k = 60 and equal weights.

At `limit` 10 the depth is 20 per side. For Q0:

- post: semantic rank 6, keyword outside 20. Score 1/66 = 0.01515.
- Any chunk in both top-20 lists scores at least 2/80 = 0.025. Any chunk in one list scores 1/61 = 0.0164 at most. So the fusion lists every both-lists chunk first, then the single-list chunks by rank, interleaving the two sides.

I computed the order of the ten hits of the live `hybrid` call (limit 10) from the ranks of the limit-50 `keyword` and `semantic` calls and it matches the printed order:

| Hybrid rank | Chunk | keyword rank | semantic rank | Score |
|---|---|---|---|---|
| 1 | `mcp-and-auth.md:725-734` | 3 | 16 | 0.0290 |
| 2 | `packages/auth/src/server.ts:1367-1401` | 18 | 9 | 0.0273 |
| 3 | `mcp-and-auth.md:759-769` | 1 | (21, outside depth 20) | 0.0164 |
| 4 | **unauth** | outside 50 | 1 | 0.0164 |
| 5 | `mcp-and-auth.md:152-165` | 2 | outside 50 | 0.0161 |
| 6 | `packages/mcp-tools/src/server.ts:251-270` | outside 50 | 2 | 0.0161 |
| 7 | `mcp-and-auth.md:754-758` | 26 (outside 20) | 3 | 0.0159 |
| 8 | `packages/auth/src/server.ts:1402-1434` | 4 | 40 | 0.0156 |
| 9 | `apps/mcp/src/app.ts:134-181` | outside 50 | 4 | 0.0156 |
| 10 | `mcp-and-auth.md:721-724` | outside 50 | 5 | 0.0154 |
| not shown | **post** | outside 50 | 6 | 0.0152 |

The ten are the two both-lists chunks, plus the top 5 of each side. The post chunk, at semantic rank 6, ties with keyword rank 6 and is eleventh or twelfth [I: the tie-break and the unlisted ranks 11-12 are not measured]. The model predicts the printed order exactly, which is the evidence that the fusion, not the chunking or the embedding, decides this.

Two facts the table shows about the fusion:

- Equal weights and k = 60 make hybrid close to an interleave of the two lists. A chunk that one side ranks 6th is outside the top 10 whenever the other side contributes five or more chunks the first side does not have: here, kb prose that matches "refuse", "server" and "request" (`mcp-and-auth.md`, `server.ts` of the auth package).
- The semantic side puts both answer chunks high (unauth 1, post 6). `semantic` mode with `limit` 10 would have shown both. `hybrid`, the default, shows one.

## Why it is the question's words [M]

- R1 and R2 use "401", "bearer", "token", "unauthorized" and "POST /mcp".
- With R2, both chunks are in the top 10 of the keyword side as well (post 10, unauth 4), and `hybrid` returns unauth 1 and post 2.
- With R1, the post chunk is still outside the keyword top 30, because it has no `401` and no `bearer` token (the code says `bearerFromHeader`, one word to BM25 [I]). Hybrid at `limit` 10 still shows it, at 10 of 10.
- So the miss is a vocabulary gap between "refuse an anonymous request" and code that says `unauthorized`, `token`, `verifyBearer`. But the gap hurts because the fusion needs both sides to agree: the semantic side found the chunk with the plain question.

## The rank-4 excerpt [M, then C]

The hit `apps/mcp/src/app.ts:223-263` showed indexed lines 223-226, the comment "Stateless server: no standalone SSE stream (GET) ... a method the endpoint never serves has nothing to protect." (Q0, hybrid, limit 50 and limit 10, 2026-12-09.)

`pickSnippet` (`packages/search/src/search-service.ts:202-229`) splits the query into terms of two or more letters (`queryTerms`): `where does the mcp server refuse an anonymous request`. It counts, per line, how many terms occur as a substring, stop words included, and keeps the first line with the highest count (`hits > bestHits`, so a tie keeps the earlier line). I ran its logic on `apps/mcp/src/app.ts` at `13390f4`, for the chunk's lines (indexed 223-263 = `main` 229-269):

- `main` line 229 ("// Stateless server: no standalone ...") has 2 hits: `server`, and `an` inside "standalone". No later line has more than 2; the first with 2 wins. Excerpt starts there (`from = best - 1`, blank line skipped).
- No line of `unauthorized` (`main` 243-258) has more than 1 hit, and none shares a content word with the question: "unauthorized" is not "refuse" or "anonymous".

For the post chunk the same rule picks `main` line 188, the Origin check ("DNS-rebinding rule ... the Origin header", hits `the`, `mcp`): the excerpt (indexed 182-185) is the first lines of the chunk, not the bearer check.

With R2 the excerpts are the right ones (unauth shows `:237 function unauthorized(...)`, post shows the two `unauthorized(` returns at `:204-207`): there a content word ("unauthorized") matches. This is [M] for the output and [C] for the reason.

## What this means for #506

The evidence does not support one change; it supports two independent ones, a certain one and a likely one:

1. **Excerpt line choice (certain, small).** Ignore stop words and match whole words, so that a line with a content word wins over a line with `an` inside "standalone"; and prefer a line with the rarer term. This does not move any chunk, so it does not meet #506's reporter criterion "bearer-check chunk in the top 5". But it would have shown the 401 code in the rank-4 hit of scenario 2 without a `grep`, only if the query has a content word that is in the code; with Q0 none of the question's words is in `unauthorized`, so even a better `pickSnippet` shows the first line again [I]. So the excerpt change helps queries with the code's words, not this one. It also touches the same function as #489, so one implementer at a time.
2. **Fusion (likely, needs a question set).** Cause of the miss in Q0 is the fusion rule: semantic rank 6 loses to keyword rank 1 to 5 prose. Options, each with what else moves: (a) weight the semantic side higher (`["RRF", {"weights": [1, 2]}]`, documented in the same turbopuffer page) or set a smaller `rank_constant` so that the top of one list counts more; (b) a deeper `limit` does not help (measured above: it lowers the rank). Every ranking change moves the answer of every query, so it needs the fixed set of questions with expected hits that #506's triage already asks for; this run has three queries and one expected chunk, which is not enough to pick a weight.
3. **Not supported by the evidence:** changing chunk boundaries (both answer chunks are semantic top 6; the split of handler and `unauthorized` is why two chunks hold the answer, but each is found), changing the embedded text (the semantic side already works), and tool text alone. For #490: the instructions already say to use `grep` for an exact name; scenario 2's `grep` for `401|Bearer` found the answer. A line "after `search` on code, confirm with `grep`" is a safe addition, not a fix [I].

**Recommendation.** Split #506's fix: (i) the excerpt change as one PR, with a test that a line with a content word beats a line with only stop-word substrings; (ii) the fusion weights as a second PR after a question set exists, measured in `semantic`, `keyword` and `hybrid` before and after. Re-run scenario 2 afterwards: in `hybrid` at 10, the post chunk in the top 5 is reachable only by (ii), and by (ii) only if the semantic side outweighs the keyword side.

## Not found, not verified

- The keyword rank of either chunk for Q0 beyond 50, and the exact hybrid rank of the post chunk at `limit` 10 (it is outside the ten shown; its rank 11-12 is computed).
- The RRF scores themselves: the tool does not print them; they are computed with the documented formula, which reproduced the order of the ten hits.
- Whether the index differs from `13390f4` in ways that matter: the library was last synced 2026-12-08T20:40Z; the ranges printed (182-222, 223-263) are the index's, 6 lines behind `main`.
- BM25 internals for `bearerFromHeader` (one word or split): inferred from the R1 keyword miss, not read from turbopuffer's tokenizer.
- The effect of the fix: no ranking change was tried, since the task changes nothing in production.

## Sources

- turbopuffer query documentation, https://turbopuffer.com/docs/query.md, "Reciprocal rank fusion" (formula, `rank_constant` default 60, weights), read 2026-12-09.
- `packages/search/src/search-service.ts` at `13390f4`: `pickSnippet` (`:202-229`), `search` (`:458-505`; depth, `rerank_by: ["RRF"]`).
- `kb/research/turbopuffer-and-embeddings.md` section 1.5 (hybrid via `multiQuery`, `$dist` is the RRF score, 0.0164 = 1/61).
- `apps/mcp/src/app.ts` at `13390f4`: `app.post("/mcp"` at `:201`, `unauthorized` at `:243`.
