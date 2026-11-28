#!/usr/bin/env bash
# Interactive launch of the marketer agent in the marketing worktree.
# Usage: kb/marketing/tools/start.sh [extra claude args]
#
# Secrets are deliberately NOT exported into the Claude session: the tools in this folder
# read the env file themselves (SHOKO_MARKETING_ENV), so the agent never needs, and its
# Bash never inherits, BSKY_APP_PASSWORD / DEV_TO_API_KEY. Only the file's path is exported.
set -euo pipefail

WORKTREE="/home/data/repos/github.com/krmrn42/shoko/.claude/worktrees/marketing"
export SHOKO_MARKETING_ENV="${SHOKO_MARKETING_ENV:-/home/data/repos/github.com/krmrn42/shoko/.env.marketing}"

[ -f "$SHOKO_MARKETING_ENV" ] || { echo "error: env file not found: $SHOKO_MARKETING_ENV" >&2; exit 1; }
command -v claude >/dev/null || { echo "error: claude not found in PATH" >&2; exit 1; }

# git and gh in the session act as the marketer's GitHub App only, never the owner
# (kb/decisions.md D27, .claude/tools/agent-github). The persona's stillshoko-bot is separate.
# shellcheck source=../../../.claude/tools/agent-github/env.sh
. "$(dirname "${BASH_SOURCE[0]}")/../../../.claude/tools/agent-github/env.sh"
agent_github_env marketer

cd "$WORKTREE"

# --agent: "Specify an agent for the current session" (CLI reference); reads .claude/agents/marketer.md.
# Optional extra MCP servers: set MARKETER_MCP_CONFIG=kb/marketing/tools/mcp.json (a copy of mcp.example.json).
# Without --strict-mcp-config the claude.ai connectors (Gmail) and other configured servers stay available.
mcp=()
[ -z "${MARKETER_MCP_CONFIG:-}" ] || mcp=(--mcp-config "$MARKETER_MCP_CONFIG")

# --disallowedTools mcp__github: the owner's user-level GitHub MCP server would act as the owner
# (D27). It takes several values, so --agent must follow it.
exec claude --disallowedTools mcp__github --agent marketer "${mcp[@]}" "$@"
