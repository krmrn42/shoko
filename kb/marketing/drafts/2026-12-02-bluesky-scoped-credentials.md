# Bluesky draft 3, 2026-12-02: read-only is a property of the credential

Topic: `plan.md` "First topics" 3 (scoping tokens for unattended agents). Chosen over topic 6 because topic 6 (`last_synced_at`) has no primary source; it is a design opinion about Shoko's own tool.
Platform: Bluesky, `stillshoko.com`, own timeline, no link, no product mention. Status: draft, not validated, not posted.

## Candidate A (247 graphemes, counted by hand; recount with the posting script's check)

```
A prompt that says read-only is a request. A token with only read permission is a limit. On GitHub, writing a file through the contents API needs the Contents write permission, so that token cannot do it. For an unattended AI agent, set the limit.
```

## Candidate B (247 graphemes, counted by hand; recount with the posting script's check)

```
The MCP security guide lists wildcard scopes (*, all, full-access) as a common mistake: a stolen broad token reaches unrelated tools. The mitigation: start with a minimal read scope, and ask for more only when a privileged call is first attempted.
```

Exact post text: `2026-12-02-bluesky-scoped-credentials-a.txt` and `-b.txt` (no trailing newline).

## Claims (all sources opened 2026-12-02)

| # | Cand. | Claim | Source and exact quote |
|---|---|---|---|
| 1 | A | Writing a file via the REST contents API needs the Contents write permission on a fine-grained token | https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens : "`PUT /repos/{owner}/{repo}/contents/{path}` \| write \| PAT" (table row; Contents permission, also `DELETE` row "write"); read endpoint: "`GET /repos/{owner}/{repo}/contents/{path}` \| read \| PAT" |
| 2 | A | A token can be granted only read permission | Same page: "When you create a fine-grained personal access token, you grant it a set of permissions." Also https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens : "You should choose the minimal permissions necessary for your needs." |
| 3 | A | "so that token cannot do it" | Inference from claim 1: a permission table row saying an endpoint needs write means a token without write is not authorised for it. GitHub's page does not state the refusal in those words. Not tested against the live API. |
| 4 | A | "A prompt that says read-only is a request; a token with only read permission is a limit" | GENERAL CLAIM, no vendor source. Holds because a prompt is text the model may follow or fail to follow (or be injected away from), while a token is checked by the server that holds the data, outside the model. Related MCP text on not trusting client-side claims: "Treating claimed scopes in token as sufficient without server-side authorization logic" (security best practices, Common Mistakes). |
| 5 | B | The MCP security guide lists wildcard scopes as a common mistake | https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices , section Scope Minimization, "Common Mistakes": "Using wildcard or omnibus scopes (`*`, `all`, `full-access`)" |
| 6 | B | A stolen broad token reaches unrelated tools | Same section, Risks: "Expanded blast radius: stolen broad token enables unrelated tool/resource access" |
| 7 | B | Start with a minimal read scope | Same section, Mitigation: "Minimal initial scope set (e.g., `mcp:tools-basic`) containing only low-risk discovery/read operations" |
| 8 | B | Ask for more only when a privileged call is first attempted | Same section: "Incremental elevation via targeted `WWW-Authenticate` `scope=\"...\"` challenges when privileged operations are first attempted" |

Not used, but read: RFC 6749 3.3 ("MAY fully or partially ignore the scope requested by the client"), via https://datatracker.ietf.org/doc/html/rfc6749#section-3.3 (first 100,000 of 186,279 characters read, which covers 3.3).
The spec version fetched is 2025-11-25; I did not check whether a newer revision exists today. Wording "the MCP security guide" is the page titled "Security Best Practices".

## Rule checks

| Rule | A | B |
|---|---|---|
| <= 280 graphemes (persona.md Bluesky: <= 280 of 300) | 247 | 247 |
| Plain text, no Markdown, no backticks, no hashtag | pass | pass (`*` is a literal asterisk inside parentheses; Bluesky does not render Markdown) |
| No link (new account, answers without links first; persona.md Language) | pass | pass |
| Does not name Shoko (persona.md ratio: at most 1 in 10; this is not a changelog line) | pass | pass |
| Product-name rule (guardrails.md line 56, #91): "AI agent" where not about one tool; a name only where the text is about that tool | "AI agent" used generically; "GitHub" named because claim 1 is about GitHub's token permissions | No agent product named; "MCP" is the protocol, the subject |
| Sentences of 20 words or fewer (persona.md) | pass (longest, sentence 3, is 20 words) | borderline: sentence 1 is 21 words; see note |
| Brief, confident, not salesy; no opinions on people or social topics; no vendor criticism | pass (states a mechanism, no criticism) | pass ("common mistake" quotes the spec's own heading; it names no vendor) |
| Claims backed by a primary source opened today | claims 1, 2 yes; 3 inference; 4 general | claims 5 to 8 all quoted |
| Never claims what the product does not do | pass (no product claim) | pass |
| Cap check | Timeline cap is 3 a week; 2 live in the week of 2026-11-27; the week of 2026-11-30 has none in `posts.md` known to me (not re-read) | same |

Note on sentence length: B's first sentence is 21 words, one over the 20-word rule in persona.md (words counted by hand). If the validator is strict, change "reaches unrelated tools" to "reaches more tools" is not shorter; instead drop "security" ("The MCP guide lists ...") to get 20.

## Recommendation

A is on topic 3 and gives an engineer something to act on; its one weak point is claim 3 (inference) and the general claim 4. B is fully quoted from the MCP spec and safer to validate, but is about the spec, not about read-only credentials. Recommend A, with B as the fallback if the validator objects to the inference.

## Opus review 2026-12-02

Chosen: **A**, fixed in place (`2026-12-02-bluesky-scoped-credentials-a.txt`). B is unchanged and not chosen.

### Defects found and fixed

| # | Where | Defect | Fix |
|---|---|---|---|
| 1 | A, sentence 3 | "On GitHub, writing a file through the contents API needs the Contents write permission" is stated for all of GitHub, but "Contents" permissions exist only for fine-grained tokens (and GitHub Apps). A classic token writes the same file with the `repo` scope, which the contents endpoint page states: "OAuth app tokens and personal access tokens (classic) need the repo scope to use this endpoint." The sentence was false for classic tokens. | Scoped to "a fine-grained token". |
| 2 | A, sentence 3 | "so that token cannot do it": "that token" pointed back across a sentence about GitHub to the generic token of sentence 2; the reference was loose. | Split off as its own sentence: "A read-only token cannot." |
| 3 | A, sentence 3 | "writing a file" named only `PUT`; `DELETE` needs write too. | "to change a file" (covers create, update and delete; all three are write rows). |
| 4 | This file, claims 5 to 8 | B's sources cite revision 2025-11-25. The current MCP revision is 2026-07-28 (versioning page: "The **current** protocol version is **2026-07-28**"). | Re-read Scope Minimization in 2026-07-28: all four quotes are present word for word. B's text stays true; the citation for B is https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices . |
| 5 | B, sentence 1 | 21 words, one over persona.md's 20. | Not fixed: B is not chosen. |

### Sources re-read 2026-12-02

- https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens , "Repository permissions for Contents": `PUT /repos/{owner}/{repo}/contents/{path}` write, PAT, additional permissions ✓; `DELETE` same; `GET` read, no additional permissions. The PUT and DELETE rows also appear under "Repository permissions for Workflows" (write, ✓). Intro: "When you create a fine-grained personal access token, you grant it a set of permissions." "These permissions are required to access private resources." "Some endpoints require more than one permission. Other endpoints work with any one permission from a set of permissions."
- GitHub's docs data file (`github/docs`, `src/github-apps/data/fpt-2022-11-28/fine-grained-pat-permissions.json`): PUT and DELETE on `/repos/{owner}/{repo}/contents/{path}` under key `contents`, `"access": "write"`, `"additional-permissions": true`; GET under `contents`, `"access": "read"`.
- https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app : "If your app specifically needs to access or edit Actions files in the `.github/workflows` directory, request the "Workflows" repository permission." So the second permission on the PUT and DELETE rows is for workflow files.
- https://docs.github.com/en/rest/repos/contents : "OAuth app tokens and personal access tokens (classic) need the repo scope to use this endpoint." (the source for defect 1)
- https://modelcontextprotocol.io/specification/versioning : current revision 2026-07-28.
- https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices , Scope Minimization: "Expanded blast radius: stolen broad token enables unrelated tool/resource access"; "Minimal initial scope set (e.g., `mcp:tools-basic`) containing only low-risk discovery/read operations"; "Incremental elevation via targeted `WWW-Authenticate` `scope="..."` challenges when privileged operations are first attempted"; Common Mistakes: "Using wildcard or omnibus scopes (`*`, `all`, `full-access`)".

### Still inference, not verified

- "A read-only token cannot." follows from the table (Contents write, or Contents plus Workflows write, are the only listed permissions for changing a file; all are write). GitHub does not state the refusal in those words, and it was not tested against the live API.
- The rendered endpoint page did not show its "Fine-grained access tokens" box to the fetch tool, so whether PUT needs Contents write *and* Workflows write, or *either*, for workflow files was not read. Either way every listed permission is a write permission, so the post's claim holds; for an ordinary file Contents write is the one that applies.
- Sentences 1, 2 and 5 are a general claim (claim 4 above), not a vendor quote.

### Rule checks on the final text

Plain text, no Markdown, backticks, link, hashtag or Shoko mention. "GitHub" is named because sentence 3 is about GitHub's tokens; "AI agent" otherwise (guardrails.md line 56). Longest sentence: 16 words. No banned word (brand.md). No vendor criticism. Caps: `posts.md` has no post in the week of 2026-11-30, so the timeline cap (1 a day, 3 a week) allows it.

### Final text (253 graphemes: all ASCII, so graphemes equal characters; confirmed by a regex match of exactly 253 characters on the file's one line, no trailing newline)

```
A prompt that says read-only is a request. A token with only read permission is a limit. On GitHub, a fine-grained token needs Contents write to change a file through the contents API. A read-only token cannot. For an unattended AI agent, set the limit.
```
