# Agent GitHub identities

Each long-running agent acts on GitHub through its own GitHub App and nothing else: never the owner's SSH key or `gh` login (`kb/decisions.md` D27, issue #150). Its launcher sources `env.sh`. From then on, `git` and `gh` in that process, its Claude session and every subagent it starts use that app's credential.

| Role | App (default name) | Launcher | Repository permissions |
|---|---|---|---|
| `lead` | `shoko-team-lead` | `kb/lead/tools/start.sh` | Contents, Pull requests, Issues, Actions, Workflows: write. Checks, Commit statuses, Metadata: read |
| `marketer` | `shoko-marketer` | `kb/marketing/tools/start.sh`, `daily-run.sh` | Contents, Pull requests, Issues: write. Actions, Checks, Commit statuses, Metadata: read |
| `reviewer` | `shoko-reviewer` | none: `review.sh` (for `merge-gate`) and the Approvals workflow | Pull requests, Contents: write (installation). Every token it mints: Pull requests write, Contents and Metadata read. Issues, Actions, Checks, Commit statuses: read |

The reviewer's app approves pull requests and nothing else (D28). GitHub counts an approval toward the ruleset only from someone who can push, so the installation has Contents write (#220 proved a read-only app's approval does not count). No token uses it: `token.sh` mints the reviewer's tokens with Pull requests write and Contents read only, and so does the Approvals workflow. The `main` ruleset also requires the last push to be approved by someone other than who pushed it, so even a token minted with Contents write could not push a change and approve it. No session runs as it; `env.sh` refuses the role.

All three are private apps owned by `krmrn42`, installed on `krmrn42/shoko` only, with no webhook. The `main` ruleset (pull request, required checks, no force-push or deletion, nobody exempt) applies to them as to anyone, so a token can create branches and pull requests but cannot change `main` without a merge. Actions write lets the lead start `Deploy` by hand for the head of `main` (the `release` agent's job). Since D28 the ruleset requires an approval that only the owner or the reviewer's app can give (`.github/CODEOWNERS`, `.github/workflows/approvals.yml`), so neither agent's app can merge anything on its own; the marketer's records in `kb/marketing/**` and `kb/launch/**` are approved by the workflow. The persona's `stillshoko-bot` (`kb/marketing/tools/gh-app-token.sh`) is a separate app in the `stillshoko` organization and is unaffected.

## How the credential reaches git and gh

```mermaid
sequenceDiagram
  participant L as Launcher (.claude/tools/agent-run/lib.sh, from start.sh / daily-run.sh)
  participant E as env.sh
  participant T as token.sh
  participant G as GitHub API
  participant C as Claude session and subagents
  L->>E: agent_github_env ROLE
  E->>T: write-gh (copies of the tools in the runtime dir)
  T->>G: JWT signed with app.pem: installation of krmrn42/shoko
  T->>G: access token limited to krmrn42/shoko (1 hour)
  T-->>E: token cached (tmpfs, 600), gh hosts.yml written
  E->>G: preflight: gh api repos/krmrn42/shoko, git ls-remote
  E-->>L: env exported; refresher started for the launcher's PID
  L->>C: exec claude (same PID)
  C->>T: git push: credential helper asks for the token
  Note over T,C: every minute while the PID lives, a fresh token<br/>is written when the cached one has under 45 minutes left
```

What `env.sh` sets, and why each one matters:

| Setting | Effect |
|---|---|
| `GH_CONFIG_DIR` = runtime dir, `GH_TOKEN` unset | `gh` reads the app token in that dir's `hosts.yml`. The refresher writes only a valid `ghs_` token there, and keeps the previous one when a refresh fails |
| `DBUS_SESSION_BUS_ADDRESS` = nowhere | `gh` falls back to the system keyring, where the owner's login is, whenever `hosts.yml` has no token. With no session bus there is no fallback: `gh` fails. Claude Code's own login is a file, not the keyring |
| `GIT_CONFIG_GLOBAL` = runtime `gitconfig`, `GIT_CONFIG_NOSYSTEM=1` | The owner's `~/.gitconfig` is not read. The bot's name and noreply email are used for commits |
| `url."https://github.com/".insteadOf git@github.com:` | The repository's SSH remote goes over HTTPS without changing the shared `.git/config` |
| `credential.https://github.com.helper` = `git-credential.sh ROLE` | git gets the app token, minted or taken from the cache |
| `core.sshCommand` refuses, `SSH_AUTH_SOCK` unset | Any SSH URL that escapes the rewrite fails with a clear message, never with the owner's key |
| `GIT_TERMINAL_PROMPT=0`, `GH_PROMPT_DISABLED=1` | Nothing waits on a prompt in an unattended run |
| Launcher flag `--disallowedTools mcp__github` | The owner's user-level GitHub MCP server, which would act as the owner, is denied in agent sessions. Not verified by a run: that server is unauthenticated today, so it exposes no tools to compare |

The tools are copied into `$XDG_RUNTIME_DIR/shoko-agents/<role>/bin` at each launch, so switching the worktree to an older branch mid-session cannot take the credential helper away.

**Limits, said plainly.** This keeps every ordinary `git` and `gh` call on the app's credential, and it fails loudly when that credential is broken. It is not a security boundary against a process that deliberately bypasses it (for example by unsetting `GH_CONFIG_DIR`): the session runs as the owner's Unix user. That user's `gh` keyring login and passphrase-protected SSH key are still on the machine, just not reachable through this environment. One agent's session could also read another app's `app.pem`, the reviewer's included: an agent that deliberately ran `review.sh` could approve its own work. The Approvals workflow holds its own copy of the reviewer's key in the `approvals` environment, which only `main` can use.

**Side effect of the D-Bus cut-off (not verified):** in an agent session, opening a browser from the desktop (`xdg-open`, an MCP sign-in, `/login`) probably fails and only shows the URL, and a Chrome started by a browser MCP server logs D-Bus errors. Copy the URL by hand. A hard boundary would need a separate Unix user or a sandbox that denies those paths. That is not built.

## Files

| Where | What | Mode |
|---|---|---|
| `~/.config/shoko-agents/<role>/app.pem` | The app's private key | 600, dir 700 |
| `~/.config/shoko-agents/<role>/app.json` | No secret. The scripts read `client_id`, `slug`, `bot_login` (`<slug>[bot]`) and `bot_email` (`<bot id>+<slug>[bot]@users.noreply.github.com`; the bot id is `GET /users/<slug>[bot]`). `create-app.py` also records `app_id`, `owner`, `html_url`, `bot_id`, `permissions`, `created` | 600 |
| `$XDG_RUNTIME_DIR/shoko-agents/<role>/` | Token cache, `gh/`, `gitconfig`, tool copies, `refresh.log`. tmpfs, rewritten at each launch (temp file, then rename). Without `XDG_RUNTIME_DIR`, as under cron, it is `~/.cache/shoko-agents/<role>/` on disk | dir 700 |

| Tool | Does |
|---|---|
| `create-app.py ROLE [--name NAME]` | Owner, once per role. Creates the app from a manifest (one confirmation in the browser), stores the key and `app.json`, then opens the install page. Refuses to overwrite an existing app |
| `env.sh` | Sourced by launchers: `agent_github_env ROLE` |
| `token.sh token ROLE` | The current token, for the credential helper. Agents never need to call it |
| `git-credential.sh ROLE get` | git credential helper |
| `check.sh ROLE` | Proves the isolation without printing a secret, and exits non-zero on any failure. `lead` and `marketer` only |
| `review.sh PR EVENT BODY_FILE HEAD_SHA` | `merge-gate`'s review as the reviewer's app, pinned to the head it judged; refuses if the head moved |

## Owner: set up (once per role)

1. `python3 -I .claude/tools/agent-github/create-app.py lead`. In the browser: Continue to GitHub, keep the name or change it, then Create GitHub App.
2. On the install page that opens: Only select repositories, then `shoko`, then Install.
3. `.claude/tools/agent-github/check.sh lead`: every line ✅.
4. Repeat for `marketer`.
5. For `reviewer` (D28), in this order, so nothing is blocked half-way:
   1. `python3 -I .claude/tools/agent-github/create-app.py reviewer`, install on `shoko` only. Check: `.claude/tools/agent-github/token.sh token reviewer | cut -c1-4` prints `ghs_`.
   2. Repository variables (Settings, Secrets and variables, Actions, Variables): `LEAD_BOT_LOGIN`, `MARKETER_BOT_LOGIN`, `REVIEWER_BOT_LOGIN` (each the `bot_login` in that role's `app.json`, `<slug>[bot]`) and `REVIEWER_CLIENT_ID` (the reviewer's `client_id`).
   3. Environment `approvals` (Settings, Environments): deployment branches `main` only, no reviewers; secret `REVIEWER_PRIVATE_KEY` = the content of `~/.config/shoko-agents/reviewer/app.pem` (paste it, then clear the clipboard).
   4. Only now apply the ruleset: `gh api -X PUT repos/krmrn42/shoko/rulesets/28249288 --input .github/rulesets/main.json`. From here every pull request needs an approval.
   5. Prove it with throwaway PRs, as #209 and #210 did (issue #212's last criterion).

## Rotate, revoke, change

- **Rotate the key:** on the app's settings page generate a new private key, replace `app.pem` (mode 600), delete the old key on GitHub, then run `check.sh`.
- **Revoke at once:** suspend or uninstall the app's installation on `krmrn42/shoko`. Tokens already minted stop working.
- **Change permissions:** edit them on the app's settings page, then accept the change on the installation page. Update the table above and D27 in the same pull request.
