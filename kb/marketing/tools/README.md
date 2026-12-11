# Marketing tools

Plumbing for the `marketer` agent's posting and launch. Small bash scripts; they need only `curl`, `jq`, `openssl`. Last verified 2026-11-27 (`bash -n`; `shellcheck` is not installed here).

## Where the credentials live

| What | Where | Mode |
|---|---|---|
| Account credentials and settings | `/home/data/repos/github.com/krmrn42/shoko/.env.marketing` (main checkout, gitignored by `.env.*`; override with `SHOKO_MARKETING_ENV`) | 600 |
| GitHub App private key | `~/.config/shoko-marketing/github-app.pem` | file 600, dir 700 |

Never in the repo, in chat or in a command line. The tools refuse an env file that is not mode 600, pass secrets to `curl` through a private temp file, and never print them. `start.sh` does not export the secrets into the Claude session; only the env file's path.

## Variable names (values never written here)

| Variable | Used by | Secret |
|---|---|---|
| `BSKY_HANDLE`, `BSKY_APP_PASSWORD` | `bsky.sh` | password: yes |
| `BSKY_PDS` (optional, default `https://bsky.social`) | `bsky.sh` | no |
| `DEV_TO_API_KEY` | `devto.sh` | yes |
| `BOT_GITHUB_PAT` (classic token of `stillshokobot`, scope `public_repo` only; expires 2027-01-08) | `gh-bot.sh` | yes |
| `ZULIP_SITE`, `ZULIP_EMAIL`, `ZULIP_API_KEY` | `zulip.sh` | key: yes |
| `ZULIP_NEWS_CHANNEL` (optional, default `industry-news`) | `zulip.sh` | no |
| `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_KEY_PATH` | `gh-app-token.sh` | no (the key file is) |
| `SHOKO_MARKETING_ENV` | all | no |

## Tools

All accept `--dry-run` (prints what would be sent; no login, no write). Every write command also requires `--validated`, your statement that `post-validator` returned PASS for that exact text.

| Tool | Does |
|---|---|
| `gh-app-token.sh token <owner>` | Prints an installation access token (1 hour) for the app installed on `<owner>`. Use: `GH_TOKEN=$(kb/marketing/tools/gh-app-token.sh token stillshoko) gh ...` |
| `gh-app-token.sh whoami` | App slug, id, owner, permissions, events, installations and their repositories. Read-only (minting a token changes nothing). |
| `bsky.sh whoami` | Logs in; prints handle, display name, bio, avatar present, labels, self-labels, whether the `bot` self-label is set. |
| `bsky.sh profile <bio-file> [--display-name "<name>"] [--bot-label] --validated` | Sets bio (256-grapheme limit), optionally display name and the `bot` self-label. Read-modify-write: `getRecord`, change only those fields, `putRecord` with `swapRecord` = the CID read, so the avatar and other fields survive and a concurrent change fails. Prints the `whoami` JSON after. |
| `bsky.sh post <file> --validated` | Text post with link facets (UTF-8 byte offsets) and the 300-grapheme limit enforced (warns above persona.md's 280). |
| `bsky.sh reply <at-uri-or-bsky.app-url> <file> --validated` | Reply with correct root and parent. Only where the persona rules allow (tagged). |
| `gh-bot.sh whoami` | `GET /user` as `stillshokobot`: login, name, bio and the token's scopes (`X-OAuth-Scopes`). Read-only. Every write below first checks login is `stillshokobot` and scopes are exactly `public_repo`, and refuses targets owned by `krmrn42` or `stillshoko` (our own repos use the app token). |
| `gh-bot.sh star <owner/repo> --validated` | Stars a repository (some lists require the opening account to star). |
| `gh-bot.sh fork <owner/repo> --validated` | Forks into `stillshokobot` and waits until the fork answers. |
| `gh-bot.sh put-file <fork> <branch> <path> <local-file> <commit-msg-file> --validated` | On the fork: creates the branch from the default branch if missing, then creates or updates one file (current blob sha). Refuses the default branch. |
| `gh-bot.sh open-pr <upstream> <stillshokobot:branch> <title-file> <body-file> --validated` | Opens a pull request; title is the file's first line. |
| `gh-bot.sh comment <owner/repo> <number> <body-file> --validated` | Comments on an issue or pull request (no discussions). |
| `zulip.sh whoami` | `GET /api/v1/users/me` as the bot: name, `is_bot`, role. Read-only. |
| `zulip.sh news [--days N]` | Messages from the last N days (default 1, at most 31) in `ZULIP_NEWS_CHANNEL`, oldest first, raw Markdown, 4,000 characters at most each; warns when the window holds more than the 1,000 it fetches. Read-only: the tool has no command that writes. The idea source in `content/sources.md`. |
| `devto.sh whoami` | `GET /api/users/me`. |
| `devto.sh draft <md-file> --validated` | Creates an article with `published: false`. |
| `devto.sh publish <id> --validated` | Sets `published: true`. No comments tool exists on purpose (persona.md). |

## The posting rule

```mermaid
flowchart LR
  d[Draft in drafts/] --> v[post-validator]
  v -->|PASS| r1[Row in posts.md: planned]
  r1 --> t[Tool with --validated]
  t --> r2[Row in posts.md: URL, verdict, outcome]
  v -->|FAIL| x[Fix or drop]
```

Nothing goes out without a PASS. Every post is recorded in `kb/marketing/posts.md` before (verdict) and after (URL, outcome). The tools do not write the ledger; the marketer does.

## Add a platform

1. Read the platform's rules; add a row to `persona.md` and get the account created by the owner (guardrails).
2. Put variable names in `.env.marketing`; add them to the table above.
3. Copy `devto.sh`: source `lib.sh`, implement `whoami` first, then write commands behind `--validated` and `--dry-run`. Use `http` from `lib.sh` (secrets through headers file, loud failures).
4. Run `whoami`, then `--dry-run`. Add the platform's `post-validator` rules before any real call.

## Launching

| Script | Does |
|---|---|
| `start.sh` | Interactive: `claude --agent marketer` in a new worktree from the remote tip of `main` (`.claude/tools/agent-run/lib.sh`, D30). |
| `daily-run.sh` | Unattended. The shared launcher (`.claude/tools/agent-run/lib.sh`, D30) gives it the credential, the lock and a new worktree from the remote tip of `main`, then runs that worktree's copy of the script. Then: `claude -p "<prompt>" --agent marketer ...` with `--permission-mode dontAsk` and a narrow `--allowedTools` list (README.md, "Scheduling"); stdin closed; one log per run, `~/.local/state/shoko-marketing/run-YYYY-MM-DD-HHMM.json` and `.err`; the body is one function so branch switches do not disturb the running script; `MARKETER_PROMPT` overrides the prompt for smoke tests. Changes only by a merged PR. |
| `mcp.example.json` | Optional extra MCP servers, used with `--mcp-config`. |

What the Claude Code docs (https://code.claude.com/docs, read 2026-11-26) say, and what they do not:

| Need | Flag or setting, verbatim | Source |
|---|---|---|
| Run as the project agent | `claude --agent <name>`: "start a session where the main thread itself takes on that subagent's tool restrictions and model". CLI: "`--agent` Specify an agent for the current session". Project agents live in `.claude/agents/`. | sub-agents, cli-reference |
| Same, as a setting | `"agent": "code-reviewer"` in `.claude/settings.json`; "The CLI flag overrides the setting". Not used here (we edit no settings). | sub-agents |
| Separate MCP config | `--mcp-config` "Load MCP servers from JSON files or strings (space-separated)"; `--strict-mcp-config` "Skip the MCP servers configured in places such as `.mcp.json`, `~/.claude.json`, or a plugin, and load the ones you pass with `--mcp-config`". Agent frontmatter `mcpServers` also works in a `--agent` session. | cli-reference, sub-agents |
| Environment variables | Docs name no env-file flag. The session inherits the launching shell's environment (`start.sh` exports `SHOKO_MARKETING_ENV`); settings files also have an `env` key (not used). `--settings <file-or-json>` exists. NOT VERIFIED: any dotenv-style loading by Claude Code itself. | cli-reference |
| Non-interactive | `claude -p "query"` / `--print`; `--output-format` `text`, `json`, `stream-json`; `--permission-mode` `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`; `--permission-prompts none` (v2.1.259+); `--allowedTools`; `--max-budget-usd` (print mode only); `--max-turns`. "In a Manual mode `claude -p` run, a call that needs approval is denied unless something approves it". | headless, cli-reference |
| Without an open window | Session `/loop` tasks need an open session (Requires open session: Yes). Desktop tasks: "only fires while the app is open and your computer is awake". Cloud tasks: "Requires machine on: No" but "Access to local files: No (fresh clone)"; local env file and key unavailable. So: a systemd user timer running `daily-run.sh` (installed, below). NOT VERIFIED: the docs do not describe systemd; the units are ordinary systemd. | scheduled-tasks, desktop-scheduled-tasks |
| Gmail connector when non-interactive | "Connectors from claude.ai are fetched only when your active authentication method is a claude.ai subscription login." They are not loaded when `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `apiKeyHelper` is active, or "`CLAUDE_CODE_OAUTH_TOKEN` holds a token from `claude setup-token`, which can only make model requests". `--bare` "does not read OAuth credentials" and skips MCP discovery. Terminal and Agent SDK sessions fetch connectors, so a plain `claude -p` run under the stored `/login` should have them. NOT VERIFIED by a real run: do one `daily-run.sh` by hand and check `mcp_servers` in the JSON log. | mcp, authentication, headless |
| Login lifetime | `claude auth status --text` shows "Sign-in ends"; when under 10 days away `claude -p` warns on stderr. The owner must `/login` again before then. | authentication |

Consequence: do not use `claude setup-token` or an API key for the daily run if the Gmail connector matters; the stored claude.ai login is what carries the connector. `daily-run.sh` refuses those variables.

### Recommended MCP servers for the marketer

Keep it minimal; the config file is optional.

| Server | Recommendation | Why |
|---|---|---|
| Gmail (claude.ai connector) | Keep (account-level, no config) | The owner email rule. Gmail cannot be added locally: the docs say Anthropic-hosted Gmail "doesn't support local OAuth from Claude Code". |
| Chrome extension, Playwright | Already in the session; none in the file by default | Reading community rules and verifying posts. `mcp.example.json` holds Playwright only, for a session that lacks it. |
| GitHub MCP server | No | Posting uses `gh` with the app token; an MCP server would need a PAT in a header, a second secret outside this folder. |
| Anything that posts (Bluesky, dev.to, X MCP servers) | No | The scripts enforce `--validated`, limits and the ledger discipline; a generic poster skips them. |

### The daily timer (installed)

| Item | Value |
|---|---|
| Units | `~/.config/systemd/user/shoko-marketer.service` and `.timer`; installed and enabled 2026-11-26; linger is on |
| Schedule | Every day 09:07 local time, up to 10 minutes random delay, `Persistent=true` (catches up after downtime), 3 hour timeout |
| Smoke test | Passed 2026-11-26 with the same flags: agent `marketer` loaded, subagents available, the Gmail send tool present as a deferred tool (load with ToolSearch before use) |
| Full unattended run | ❌ Not started: the first is 2026-11-27. Read its log, then extend the allowlist by a PR if something needed was denied |

- Check: `systemctl --user list-timers shoko-marketer.timer`; `journalctl --user -u shoko-marketer.service`; logs in `~/.local/state/shoko-marketing/`.
- Pause: `systemctl --user disable --now shoko-marketer.timer`. Resume: `systemctl --user enable --now shoko-marketer.timer`.
- Run once by hand: `systemctl --user start shoko-marketer.service`, or `kb/marketing/tools/daily-run.sh` from any checkout: it replaces the worktree and runs `main`'s copy (smoke test: set `MARKETER_PROMPT`; `AGENT_RUN_DRY_RUN=1` only says what would happen).
- The Gmail connector needs the stored claude.ai login, which expires: the owner signs in again before it lapses (`claude auth status --text`).
