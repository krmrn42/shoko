# Third-party sentences T1 to T8 of the guide "Grep vs semantic search for AI agents" (issue #507, read 2026-12-09)

Question: does each sentence the guide (#502, plan item M-028) says about other people's software and studies match its own source? Every source below was fetched as raw text on 2026-12-09 (`curl` of the page, its `.md` form or the PDF, converted with `pdftotext`; the talk through the video's caption track, see T8) and searched, not read through a summarising fetch. Quotes are copied exactly. Labels: [verified] the quote is on the source page; [inferred] my reasoning; [not verified] not read. Nothing here edits the page; the wording suggestions are for the marketer.

## Answer in three lines

1. All eight sentences are supported by their sources as the page words them. No sentence is cut.
2. Five need a small change or a caveat so a reader is not misled: T3 (the O(m x n) bound is for one search, not for iterating over all matches), T5 (the `grep` Claude Code runs is the embedded `ugrep`), T6 (the words are the newsletter's, not the interviewee's), T7 (the post does not say whether 12.5% is relative or in points), T8 (the intermediate "read limit alone" figure is only given in the video, as "one in five").
3. No criterion of #502 changes, except that its status line "T1 to T8 read through WebFetch" is now settled by this record.

## Recommendation

Publish T1 to T8 with the wording in the "Page may say" column. Keep each citation link as the page has it. Disclose in the page what it already discloses: Cursor and the talk's speaker sell search infrastructure (Cursor an agent, turbopuffer a search database that Shoko also uses), and the Claude Code statements come from Anthropic's own docs and from a newsletter interview with its creator.

## Table

| # | Sentence as the page states it | Verdict | Page may say |
|---|---|---|---|
| T1 | "By default, ripgrep respects gitignore rules and skips hidden files, hidden directories and binary files." | Supported | as is |
| T2 | ripgrep is built on Rust's regex engine, which leaves out look-around and backreferences; `rg -P` switches to PCRE2, which has both | Supported | as is |
| T3 | The Rust engine states a worst case of O(m x n) for a search | Supported, with a limit | add "for one search (`find`, `is_match`)" |
| T4 | RRF: `1/(k + rank)` per list, summed; the 2009 paper fixed k at 60 and fuses ranks "without regard to the arbitrary scores" | Supported | as is |
| T5 | On macOS, Linux and WSL, Claude Code leaves Glob and Grep out by default and searches with `find` and `grep` through its shell | Supported | optionally add "(embedded `bfs` and `ugrep`)" |
| T6 | A newsletter's summary of an interview: vector databases tried, "stale indexes, permission complexity", glob and grep beat everything | Supported; the words are the newsletter's | as is; do not attribute the quoted words to the interviewee |
| T7 | Cursor: 12.5% (6.5% to 23.5%) from its own evals; retention +0.3%, +2.6% at 1,000+ files; grep plus semantic search best | Supported | as is; do not write "points" |
| T8 | The AI Engineer talk: 50 tasks; about 65% to about 87%; read limit gave part; recall barely changed; speaker at turbopuffer; Voyage AI embeddings | Supported by the video; no disagreement with the write-up | as is; may name `voyage-code-3` |

## T1 and T2: ripgrep README

- Source: https://github.com/BurntSushi/ripgrep (raw text: https://raw.githubusercontent.com/BurntSushi/ripgrep/master/README.md), read 2026-12-09, default branch. The README has no date.
- T1 [verified]: "By default, ripgrep will respect gitignore rules and automatically skip hidden files/directories and binary files. (To disable all automatic filtering by default, use `rg -uuu`.)"
- T2 [verified]: "It is built on top of [Rust's regex engine](https://github.com/rust-lang/regex)." and "ripgrep has optional support for switching its regex engine to use PCRE2. Among other things, this makes it possible to use look-around and backreferences in your patterns, which are not supported in ripgrep's default regex engine. PCRE2 support can be enabled with `-P/--pcre2` (use PCRE2 always) or `--auto-hybrid-regex` (use PCRE2 only if needed)."
- Note [inferred]: the README says look-around and backreferences are "not supported in ripgrep's default regex engine"; it does not say the Rust engine "leaves them out" in those words, but the regex crate page (T3) does.

## T3: regex crate documentation

- Source: https://docs.rs/regex/latest/regex/ (HTML, text extracted), read 2026-12-09. The page shows the crate's latest version, not a dated release.
- [verified]: "The regex syntax supported by this crate is similar to other regex engines, but it lacks several features that are not known how to implement efficiently. This includes, but is not limited to, look-around and backreferences. In exchange, all regex searches in this crate have worst case O(m * n) time complexity, where m is proportional to the size of the regex and n is proportional to the size of the string being searched."
- Limit [verified]: the same page says "the worst case time complexity bound of O(m * n) applies to methods like Regex::is_match, Regex::find and Regex::captures. It does not apply to Regex::find_iter or Regex::captures_iter. ... the worst case time complexity for iterators is O(m * n^2)." A grep that prints every match iterates, so "worst case O(m x n)" holds per search, not for listing all matches. The page's sentence ("for a search") is true; keep it at "one search".
- Also: "m is proportional to the size of the regex", not equal to it; the page says "the size of the pattern", which is close enough.

## T4: Reciprocal Rank Fusion paper

- Source: Cormack, Clarke, Büttcher, "Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods", SIGIR '09, July 19-23, 2009, Boston. https://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf, read 2026-12-09 (PDF text via `pdftotext`).
- [verified]: "RRFscore(d in D) = sum over r in R of 1 / (k + r(d)), where k = 60 was fixed during a pilot investigation and not altered during subsequent validation." (The formula is typeset; the plain text splits it over lines.)
- [verified]: "RRF is simpler and more effective than Condorcet Fuse, while sharing the valuable property that it combines ranks without regard to the arbitrary scores returned by particular ranking methods [4]."
- Limit [inferred]: the sentence about arbitrary scores is the paper's description of a property of rank fusion that RRF shares with Condorcet Fuse (citing its reference [4]). The page uses it for RRF only, which is what the paper says. "Introduced it" is the paper's own framing (its abstract: "Reciprocal Rank Fusion (RRF), a simple method for combining the document rankings from multiple IR systems"); I did not search for earlier uses of the formula [not verified].
- The paper's k = 60 is for its TREC experiments; it says "k = 60 was near-optimal" in its pilot runs. The page says only "fixed k at 60", which is true.

## T5: Claude Code tools reference

- Source: https://code.claude.com/docs/en/tools-reference (Markdown form `.md` fetched), read 2026-12-09. No page date; the docs change with releases, so the claim is "as of 2026-12-09".
- [verified]: "On macOS, Linux, and WSL, Claude Code leaves Glob and [Grep] out of the default tool set, and Claude searches with `find` and `grep` through the Bash tool instead. In Claude's shell those two commands run embedded versions of `bfs` and `ugrep`, and the searches reach your hooks and permission rules as `Bash` calls." On Windows: "it's part of the default tool set."
- Limit [verified]: the tools come back in listed cases (`--tools`/`--allowedTools` naming them, `Bash` removed, a subagent listing them without `Bash`, Code Mode). "By default" on the page is right.
- Wording: the page says "its Glob and Grep tools" and "`find` and `grep` through its shell"; correct. The `grep` there is the embedded `ugrep`, not GNU grep or ripgrep; the page does not say otherwise.

## T6: The Pragmatic Engineer newsletter (a summary of an interview)

- Source: https://newsletter.pragmaticengineer.com/p/building-claude-code-with-boris-cherny, "Building Claude Code with Boris Cherny", by Gergely Orosz, dated "Mar 04, 2026" on the page; read 2026-12-09. The post is a podcast episode with Boris Cherny, creator and head of Claude Code at Anthropic; the section is headed "Here are 10 observations from this conversation that I found the most interesting:".
- [verified], observation 3: "Claude Code's "agentic search" is really just glob and grep, and it outperformed RAG. The team tried several approaches to make agentic search better: local vector databases, recursive model-based indexing, and other fancy approaches. All had downsides (stale indexes, permission complexity). Plain glob and grep, driven by the model, beat everything."
- Whose words: the newsletter author's (Orosz's) paraphrase of the conversation. There are no quotation marks around any of it; the only quote marks in the observation belong to the term "agentic search". The phrase "stale indexes, permission complexity" is not shown as Cherny's wording. The page already says "a newsletter's summary of an interview with its team"; keep that framing and do not write "Cherny said". I did not listen to the episode [not verified: whether Cherny used those words].
- Interested party: the interviewee leads Claude Code at Anthropic, whose docs are T5 and whose model the page's reader drives. The page's "each result comes from a team that builds an agent or works on search" covers it.

## T7: Cursor, "Improving agent with semantic search"

- Source: https://cursor.com/blog/semsearch, dated "Nov 6, 2025" (category: research) on the page; read 2026-12-09.
- [verified]: "we've found that semantic search significantly improves agent performance, especially over large codebases: Achieving on average 12.5% higher accuracy in answering questions (6.5%-23.5% depending on the model)."
- [verified], own evaluations: "We maintain an evaluation dataset, Cursor Context Bench, focused on retrieving information in codebases with known correct answers. ... The comparison looks at performance with two sets of available tools: one that includes semantic search and one that does not."
- [verified], online test: "We ran an A/B test where both groups used the same model, but one group's agent had access to semantic search while the other relied solely on traditional search tools like grep. ... We see agent code retention increases by 0.3% when semantic search is available. This effect increases to 2.6% on large codebases with 1,000 files or more."
- [verified]: "Our agent makes heavy use of grep as well as semantic search, and the combination of these two leads to the best outcomes."
- Limit: the post does not say whether 12.5%, 0.3% and 2.6% are relative changes or percentage points, and does not publish the dataset or the test size. The AI Engineer write-up (T8) calls the 12.5% an average "across models" and describes Composer's gain as a "relative" improvement. Keep the page's "12.5% higher accuracy" and "rose 0.3%", and do not write "points". Cursor also says "Semantic search is currently necessary to achieve the best results, especially in large codebases", which is stronger than the page; the page does not claim it.
- Interested party: Cursor sells an agent that uses semantic search (the post says it "trained our own embedding model"). The page says each result "comes from a team that builds an agent or works on search".

## T8: AI Engineer Europe 2026 talk, checked against the video

- Event write-up: https://ai.engineer/talks/zKk7sDMGDEQ-benchmarking-semantic-code-retrieval-on-claude (also `.md`), no date on the write-up; read 2026-12-09.
- Video, the primary source: https://www.youtube.com/watch?v=zKk7sDMGDEQ, "Benchmarking semantic code retrieval on Claude Code — Kuba Rogut, Turbopuffer | AI Engineer", upload date 2026-06-03 (yt-dlp metadata). How I read it: yt-dlp downloaded the English caption track (YouTube's automatic captions) and I searched it. I did not watch or listen to it, and automatic captions mishear ("cloud code" for Claude Code, "Turbo Puffer", "T Puffer"). Every number below is also on the write-up, and the two agree, so a mis-transcription would have to be the same in both.

Per item the sentence needs:

| Item | Write-up | Video (caption time) | Agree? |
|---|---|---|---|
| 50 tasks | "The aggregate covers 50 tasks in Rogut's experiment, not the full public benchmark." | "This is across 50 tasks by default" (00:08:34) | Yes |
| About 65% to about 87% | table: stock 65% file precision, windowed + semantic 87% | "the baseline it hit like 65% precision, 33% on line precision and 43% on symbol"; "windowed grep plus semantic search got it to like 87% file precision" (00:06:44 to 00:06:53) | Yes |
| Read limit gave part | "Limiting Claude Code to 50 lines per read accounted for part of the gain"; "the entire increase ... cannot be attributed to semantic search alone" | three conditions: stock, "a max of 50 line reads at a time", the same plus the search tool (00:05:53 to 00:06:03). Intermediate: "with windowed grep it was one in five reads was a irrelevant file and then with semantic search there's only one in eight" (00:07:17 to 00:07:22) | Yes. Video gives the middle figure only as "one in five" wasted, about 80% precision [inferred from one in five]; the read limit took stock from about 65% to about 80%, semantic search added about 7 points to 87% |
| Stock found most files; line recall weaker | "Stock Claude Code has the highest file recall ... Its line recall is weaker" | "cloud code actually does win the file recall"; "line recall where it drops a lot more" (00:07:52 to 00:08:00) | Yes |
| Recall barely changed with search added to limited reads | "roughly similar aggregate recall, with some decreases when semantic search is added" | "windowed grep and windowed grep plus semantic search kind of have the same recall" (00:08:15) | Yes |
| Different names vs identifiers | "Semantic search found related implementations across libraries that used different names. Grep won when an early match gave the agent an identifier it could trace through imports." | semantic search "good at finding a lot of behavior adjacent files that didn't have the same kind of keywords"; grep won when "tracing through imports and ... able to find the keywords in the first or second tool call" (00:09:00 to 00:09:33) | Yes |
| Speaker's employer | "Kuba Rogut, Deployed Engineer, turbopuffer" | "My name is Kuba. I'm here from Turbo Puffer." (00:00:20) | Yes |
| Embedding model | "The embedding model is voyage-code-3." | "uh embedding model Uh Voyage code three. Okay. And which vector DB? Turbo puffer." (00:11:30 to 00:11:34) | Yes |
| "not answer accuracy" caveat | "Retrieval precision and recall are not answer accuracy or task completion." | not said in these words; the speaker says the benchmark "tests ... did it find certain files? ... certain lines ... certain symbols" rather than whether the agent solved the task (00:05:22 to 00:05:27) | Same point. The sentence is the write-up's, and the page already says "the write-up notes" |

- Disagreements between the write-up and the video: none found. Two small differences: the write-up says "a Voyage code model" in one place and "voyage-code-3" in another; the video says both in the same order. The video also carries a point the page leaves out and need not add: the speaker says Claude Code's gain is smaller than Cursor's because Claude Code "is built for just grepping" and treats the search tool as an extra (00:09:55 to 00:10:19).
- Scope [verified, write-up]: the tool in the experiment was the speaker's own (TurboGrep, "TPuff Search"); "At recording time, Rogut described V1 as open source and V2 as awaiting release". The numbers are "Rogut's reported experimental results, not a general guarantee for other models or repositories".
- Interested party: turbopuffer sells the database the experiment ran on. The page discloses it, and that Shoko uses turbopuffer and Voyage AI.
- Event name: the write-up page says "AI Engineer Europe 2026". The page's wording is right.

## Where a sentence may mislead (for the marketer)

1. T3: say "one search", not "a grep" or "every match". [verified above]
2. T5: "`grep`" in Claude Code's shell is `ugrep`. A reader who tests ripgrep behaviour (T1, T2) will not be testing Claude Code's search; the page does not claim they are the same, but it puts T1 to T3 (ripgrep) next to T5. One clause can say so.
3. T6: the quoted words are the newsletter's. Keep "a newsletter's summary".
4. T7: relative or absolute is not stated by Cursor.
5. T8: the 65% to 87% jump is two changes (limit and search); the page says so. The video makes the split about 65% to 80% to 87%, only as "one in five" and "one in eight" wasted reads.

## Not verified

- Whether Cherny used the T6 words in the episode (the audio was not heard).
- That the 2009 paper is the first use of the RRF formula (T4).
- The docs pages (T1, T3, T5) change over time; each is read on 2026-12-09 only.
- Video content beyond the caption text: slides and demo shown on screen. The write-up describes them; I did not see them.
