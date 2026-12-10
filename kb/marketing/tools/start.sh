#!/usr/bin/env bash
# Interactive launch of the marketer agent. How every agent session starts (credential, lock, a new
# worktree from the remote tip of main, then this script's copy in that worktree):
# .claude/tools/agent-run/lib.sh (kb/decisions.md D30).
# Usage: kb/marketing/tools/start.sh [extra claude args]   (any copy: it runs main's copy of itself)
#
# Secrets are deliberately NOT exported into the Claude session: the tools in this folder
# read the env file themselves (SHOKO_MARKETING_ENV), so the agent never needs, and its
# Bash never inherits, BSKY_APP_PASSWORD / DEV_TO_API_KEY. Only the file's path is exported.
set -euo pipefail

# The whole run is one function, so bash has parsed it before its worktree is replaced.
main() {
export SHOKO_MARKETING_ENV="${SHOKO_MARKETING_ENV:-/home/data/repos/github.com/krmrn42/shoko/.env.marketing}"
[ -f "$SHOKO_MARKETING_ENV" ] || { echo "error: env file not found: $SHOKO_MARKETING_ENV" >&2; exit 1; }

# git and gh in the session act as the marketer's GitHub App only, never the owner
# (kb/decisions.md D27, .claude/tools/agent-github). The persona's stillshoko-bot is separate.
# shellcheck source=../../../.claude/tools/agent-run/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/../../../.claude/tools/agent-run/lib.sh"
agent_run_start marketer kb/marketing/tools/start.sh "$@"
agent_run_zulip

# --agent: "Specify an agent for the current session" (CLI reference); reads .claude/agents/marketer.md.
# --mcp-config: the marketer's own Zulip bot, channel `marketer` (D35), and optional extra MCP
# servers: set MARKETER_MCP_CONFIG=kb/marketing/tools/mcp.json (a copy of mcp.example.json).
# Without --strict-mcp-config the other configured servers stay available.
cfg=()
[ -z "$AGENT_RUN_ZULIP" ] || cfg+=("$AGENT_RUN_ZULIP")
[ -z "${MARKETER_MCP_CONFIG:-}" ] || cfg+=("$MARKETER_MCP_CONFIG")
mcp=()
[ ${#cfg[@]} -eq 0 ] || mcp=(--mcp-config "${cfg[@]}")

# The first prompt comes before the options: after --disallowedTools (several values) it would be
# read as one more value. A first prompt only when earlier work was moved aside.
first=()
[ -z "$AGENT_RUN_NOTE" ] || first=("You are on a new branch, $AGENT_RUN_BRANCH, from the latest ${AGENT_RUN_BASE:-origin/main}.$AGENT_RUN_NOTE")
# --disallowedTools mcp__github: the owner's user-level GitHub MCP server would act as the owner
# (D27). It and --mcp-config take several values, so each is followed by another option.
agent_run_exec claude "${first[@]}" --disallowedTools mcp__github "${mcp[@]}" --agent marketer "$@"
}

main "$@"; exit
