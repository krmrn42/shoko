# Launch listings

Checked on 2026-11-22 against each service's live documentation. Directory processes change often: re-read the cited page on the day you submit. Nothing here has been submitted. Every row is ❌ Not started.

Cost rule: every listing must cost $0. Paid options exist on some services (named below) and are skipped.

## Do these first, in this order, on launch day

All listings need the final URLs, so they come after checklist step 4 ("Switch the public URLs", `kb/launch-checklist.md`) and are step 12 of it.

Prerequisites that apply to every row:

- P1. `https://stillshoko.com` and `https://mcp.stillshoko.com` answer with valid certificates, and `curl https://mcp.stillshoko.com/.well-known/oauth-protected-resource/mcp` shows `resource: https://mcp.stillshoko.com/mcp` (checklist step 4).
- P2. Legal pages final: no draft marker and no `[TODO` on terms, privacy, subprocessors (checklist step 9). Directories link to the privacy policy.
- P3. `support@`, `security@` and `hello@stillshoko.com` reach you (checklist step 10).
- P4. The billing sentence: Stripe live billing has been on since 2026-11-23, so every text states the prices (`copy.md`). Checklist step 11 is still 🚧 (test subscription not ended, metered usage unseen on a real invoice, issue #50): confirm the pricing page still shows how to start the paid plan on the day.
- P5. A public GitHub repository, for the rows that need one. `kb/research/go-to-market.md` 2.1 suggests `stillshoko/mcp` holding a README, example configs, `server.json` and a changelog. The Shoko repository is private and stays so. Copy `server.json` (repository root) into it.

## Ordered table

| # | Where | Submission URL | What it needs (from the cited page) | Cost | What must be true first | Status |
|---|---|---|---|---|---|---|
| 1 | Official MCP Registry | CLI, no web form: `mcp-publisher publish` ([quickstart](https://modelcontextprotocol.io/registry/quickstart)) | `server.json` with a `remotes` entry (see below); name `com.stillshoko/shoko` proved by a DNS TXT record on the apex of `stillshoko.com`; the remote URL must be publicly accessible; `description` at most 100 characters ([remote servers](https://modelcontextprotocol.io/registry/remote-servers), [authentication](https://modelcontextprotocol.io/registry/authentication)). Registry is in preview: data resets can happen | $0 | P1 to P3, and the TXT record published (see "Registry: ownership and publishing") | ❌ Not started |
| 2 | Claude Connectors Directory | [claude.ai/directory/manage](https://claude.ai/directory/manage), Submit new, MCP connector ([submission](https://claude.com/docs/connectors/building/submission)) | Remote HTTPS URL; OAuth 2.0; every tool has a `title` and `readOnlyHint` or `destructiveHint` (Shoko sets title and `readOnlyHint: true` on all five, `packages/mcp-tools/src/server.ts`); you ran every tool as a custom connector or in MCP Inspector; documentation URL (`https://stillshoko.com/docs`), privacy policy URL (`https://stillshoko.com/privacy`), support contact (`support@stillshoko.com`), icon; listing: name up to 100, one-liner up to 200, description up to 2,000 characters; the seven compliance acknowledgments (read them: they cover prompt injection and conversation data). Your account must be on a paid Claude plan. Listed as "Community" after an automated scan; "Verified" is a separate review. Escalation: `mcp-review@anthropic.com` | $0 (needs a paid Claude plan you already hold; not verified that the owner has one) | P1 to P3. Auth metadata must be reachable from Anthropic's egress range `160.79.104.0/21`, so no WAF rule may block it ([authentication](https://claude.com/docs/connectors/building/authentication)). Shoko serves DCR and CIMD (D10) | ❌ Not started |
| 3 | Smithery | `smithery mcp publish "https://mcp.stillshoko.com/mcp" -n <org>/shoko` or the dashboard at smithery.ai ([docs](https://smithery.ai/docs/build/publish)) | Streamable HTTP server. Smithery scans the server; a server behind OAuth may fail the scan (a 403 troubleshooting entry exists). A static server card at `/.well-known/mcp/server-card.json` skips scanning; Shoko does not serve one | $0 expected; I could not load the pages directly (404), so the command and cost come from search results only. Verify on the day | P1. Decide whether the scan can pass an OAuth-only server | ❌ Not started |
| 4 | Glama | glama.ai/mcp/servers, "Add Server" (sign in with GitHub) | Indexes public GitHub repositories automatically and scores README and tool descriptions. Third-party notes say HTTP-only servers may not be accepted. I could not load Glama's help page | $0 (boosted listings are paid: skip) | P5. Lower priority: may not fit a closed-source remote server | ❌ Not started |
| 5 | awesome-remote-mcp-servers | Pull request to [jaw9c/awesome-remote-mcp-servers](https://github.com/jaw9c/awesome-remote-mcp-servers) | Add a table row: name, category, URL, authentication, maintainer. Criteria: production ready, maintained, proper auth. The README's own auth rules disagree with each other (OAuth only, or OAuth or API key); Shoko offers both | $0 | P1, P2. Do not open a pull request against awesome-mcp-servers: its CONTRIBUTING.md says remote-only servers belong in the remote list | ❌ Not started |
| 6 | mcp.so | [mcp.so/submit](https://mcp.so/submit) | Form: repository URL (required), name, type (choose Remote Server). A $39 "publishing fee" option exists: skip it, use the standard submission | $0 (standard) | P5 (the form asks for a repository URL) | ❌ Not started |
| 7 | PulseMCP | none | The submit page says it is not accepting submissions and that servers published to the official registry are picked up automatically once it reopens | $0 | Row 1 done | ❌ Not started (nothing to submit) |
| 8 | VS Code | none | No submission form found. VS Code's `@mcp` gallery reads the official registry (GitHub blog, not confirmed on a VS Code page). Row 1 is the action | $0 | Row 1 done | ❌ Not started (nothing to submit) |
| 9 | Cursor | [cursor.directory/plugins/new](https://cursor.directory/plugins/new) (found by search; the page returned 429 when fetched) | Sign in with GitHub or Google, give a public GitHub repo URL; components are detected from files such as `.mcp.json`; automated security scan. A Cursor staff reply on the forum says to ship an MCP server as a plugin. Review backlog reported | $0 | P5 with a `.mcp.json` pointing at the endpoint. Not verified: current form fields | ❌ Not started |
| 10 | ChatGPT (OpenAI) | [platform.openai.com/plugins](https://platform.openai.com/plugins), "Upload new or existing plugin" ([submission](https://developers.openai.com/apps-sdk/deploy/submission)) | Organization owner or Apps Management Write; individual or business verification in organization settings; stable public HTTPS endpoint; website, support, privacy and terms URLs; a file with a challenge token at `/.well-known/openai-apps-challenge` on the MCP host or an eligible parent domain; a test account that needs no MFA or email codes; 5 positive and 3 negative test cases; a demo video; icons; a ZIP with a plugin manifest | No fee mentioned on the page. Not verified whether identity or business verification costs anything | P1 to P3. **Gap:** neither `apps/mcp` nor `apps/web` serves `/.well-known/openai-apps-challenge` today; it needs a route (a small code change, not made here). Needs a pre-verified test account and a recorded video | ❌ Not started |
| 11 | Show HN | [news.ycombinator.com/submit](https://news.ycombinator.com/submit), title starting "Show HN" ([rules](https://news.ycombinator.com/showhn.html)) | The page says Show HN is for something people can try, ideally without signups, and that sign-up and landing pages are off topic. The guidelines say not to post generated text (so the owner must write the post by hand; `copy.md` has a facts sheet, not post text) and not to ask for upvotes ([guidelines](https://news.ycombinator.com/newsguidelines.html)) | $0 | A no-signup way to try it (see below). Be present for about 6 hours | ❌ Not started |
| 12 | Reddit: r/mcp, r/ClaudeAI, r/cursor, r/LocalLLaMA | reddit.com/r/<name>/submit | I could not fetch Reddit, so no rule was verified. Read each subreddit's rules for self-promotion first. Research says one launch post, then be a user | $0 | Rows 1 and 2 live; the post must show something concrete | ❌ Not started |
| 13 | Atlassian Community, Linear, Notion and GitHub communities | each forum's own sign-up | Answer questions first, link rarely (go-to-market 2.4). Not checked today | $0 | Real answers to give | ❌ Not started |
| 14 | Product Hunt | producthunt.com | Research says launch around day 45, not day 1. Not checked today | $0 | Stable product, maker account | ❌ Not started (not for launch week) |

Skipped as not $0 or not applicable: mcp.so paid publishing ($39), Glama boosted listings, any paid newsletter placement.

## Registry: ownership and publishing

What the current docs say, and what it means here.

- **Name.** `com.stillshoko/shoko`. Domain-based names are the reverse-DNS form of the domain. The schema pattern is `^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$`.
- **Ownership is proved with a DNS TXT record on the apex `stillshoko.com`**, not on a subdomain or selector such as `_mcp-auth.`. The registry does not check that the remote URL is on your domain.
- **It can only be published once DNS is live and the TXT record has propagated.** `mcp-publisher login dns` reads the record. The remote URL must also answer publicly, so do it after checklist step 4.
- **Route 53 caution.** The apex already has a TXT record set with other values in it (owner-actions.md, "Custom domain: DNS records": two existing values, plus the `google-site-verification` one). A name has one TXT record set holding every value, so add the `v=MCPv1; ...` string as another line of that set. Do not replace it. This is the same care as checklist step 1.
- **Alternative with no DNS edit:** HTTP authentication serves `/.well-known/mcp-registry-auth` on `stillshoko.com` (plain text, status 200, no redirect, under 4096 bytes). That needs a route in `apps/web`, which does not exist. DNS is the simpler path.
- **Commands** (from the authentication page, Ed25519, needs OpenSSL 3). Run in a scratch directory, never in the repository, and keep `key.pem` out of git:

```sh
MY_DOMAIN="stillshoko.com"
openssl genpkey -algorithm Ed25519 -out key.pem
PUBLIC_KEY="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "${MY_DOMAIN}. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
# add the quoted value as a new line of the apex TXT record set in Route 53, wait, then:
dig TXT stillshoko.com +short          # the MCPv1 line must appear
PRIVATE_KEY="$(openssl pkey -in key.pem -noout -text | grep -A3 "priv:" | tail -n +2 | tr -d ' :\n')"
mcp-publisher login dns --domain "${MY_DOMAIN}" --private-key "${PRIVATE_KEY}"
mcp-publisher validate                  # from the directory holding server.json
mcp-publisher publish
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.stillshoko/shoko"
```

- **Install the CLI:** `brew install mcp-publisher`, or the release binary from github.com/modelcontextprotocol/registry/releases.
- **Where `server.json` lives.** The docs run `mcp-publisher init` and `mcp-publisher publish` in the server's project directory, with `server.json` there. It is at the repository root: `server.json`. No other location is required by the docs. Whether `publish` accepts a path argument was not checked.
- **What it contains.** Schema `2025-12-11` (the newest in the registry's changelog). Name, title, an 80-character description (limit 100), version `0.1.0` (matches `SERVER_INFO` in `packages/mcp-tools/src/server.ts`), `websiteUrl`, and one `streamable-http` remote at `https://mcp.stillshoko.com/mcp`. No `repository` field: the repository is private, and a link that does not open is worse than none. Add it if you publish the public repository from P5. No `icons`: the docs require an HTTPS URL of at most 255 characters and I did not confirm the icon's public URL. No `headers`: OAuth is discovered by the client, and API keys are optional.
- **Validated** on 2026-11-22 against the published schema with Ajv: valid.
- **Versioning.** A published version cannot be edited. To change the text, bump `version` (the docs page "Versioning Published MCP Servers" has the rules; not read in full).

## Show HN prerequisite

The Show HN rules ask for something people can try without barriers. Today Shoko needs a sign-up with a verified email before anything works, and there is no public demo library. `kb/research/go-to-market.md` also puts Show HN in week 4, after listings and a private beta. Until a no-signup demo exists, a Show HN risks being treated as a landing page. Options, all small: a public library of Shoko's own docs with a read-only public endpoint (needs product work, not done here), or a post that links to the quickstart and says plainly that an account is needed. Since D25 a public repository cannot be indexed without the app installed on its account, so a "try it on this repo" demo needs the owner's own installation. Do not post before choosing.

## Not verified today

- Smithery's and Glama's current submission pages (404 or no content when fetched).
- Reddit rules (Reddit cannot be fetched from here).
- Cursor's current form fields (429).
- Whether OpenAI's verification step costs money.
