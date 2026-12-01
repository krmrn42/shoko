#!/usr/bin/env bash
# Unattended daily run of the marketer, for a systemd user timer or cron (see README).
# The prompt lives here; kb/marketing/README.md, "Scheduling", describes the timer. How every agent
# session starts (credential, lock, a new worktree from the remote tip of main, then this script's
# copy in that worktree): .claude/tools/agent-run/lib.sh (kb/decisions.md D30). Below that call,
# this file is the copy in the new worktree, whatever copy systemd started.
set -euo pipefail

# The whole run is one function, so bash has parsed it before its worktree is replaced.
main() {

export SHOKO_MARKETING_ENV="${SHOKO_MARKETING_ENV:-/home/data/repos/github.com/krmrn42/shoko/.env.marketing}"
LOGDIR="${XDG_STATE_HOME:-$HOME/.local/state}/shoko-marketing"
mkdir -p "$LOGDIR"; chmod 700 "$LOGDIR"

[ -f "$SHOKO_MARKETING_ENV" ] || { echo "error: env file not found: $SHOKO_MARKETING_ENV" >&2; exit 1; }

# The Gmail connector needs the claude.ai subscription login. Per the MCP docs, connectors are NOT
# loaded when ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, apiKeyHelper, or CLAUDE_CODE_OAUTH_TOKEN
# (from `claude setup-token`) is active, and --bare skips MCP discovery and OAuth login. So refuse them.
for v in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN; do
  [ -z "${!v:-}" ] || { echo "error: $v is set; it would disable the claude.ai Gmail connector. Unset it." >&2; exit 1; }
done

# shellcheck source=../../../.claude/tools/agent-run/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/../../../.claude/tools/agent-run/lib.sh"
agent_run_start marketer kb/marketing/tools/daily-run.sh "$@"
LOG="$LOGDIR/run-$(date +%F-%H%M).json"

# MARKETER_PROMPT overrides the prompt (used for a smoke test of the flags).
PROMPT="${MARKETER_PROMPT:-}"
[ -n "$PROMPT" ] || PROMPT="Daily marketing run. Read .claude/agents/marketer.md and kb/marketing/README.md in the worktree $AGENT_RUN_WORKTREE, then execute the daily run loop as the marketer. Delegate all real work to subagents (sonnet, opus or haiku). The worktree is already on a new branch, $AGENT_RUN_BRANCH, from the latest ${AGENT_RUN_BASE:-origin/main}.$AGENT_RUN_NOTE"

# --permission-mode dontAsk: "denies every call that would otherwise prompt" except what --allowedTools or
# permissions.allow rules allow. --permission-prompts none: nobody can answer prompts (v2.1.259+).
# NOT VERIFIED: that this allowlist is enough for the full daily loop; read the first logs and extend it.
# NOT VERIFIED: that the Gmail connector tools run unattended under dontAsk; the first run needs
#   --allowedTools entries for the exact tool names (mcp__claude_ai_Gmail__send_message, ...).
opts=(-p "$PROMPT" --agent marketer --name "marketer-daily-$(date +%F)"
      --permission-mode dontAsk --permission-prompts none
      --allowedTools "ToolSearch,Read,Write,Edit,Glob,Grep,Agent,WebFetch,WebSearch,Bash(git *),Bash(gh pr *),Bash(gh issue *),Bash(gh label list*),Bash(gh run *),Bash(./kb/marketing/tools/*),Bash(kb/marketing/tools/*),mcp__claude_ai_Gmail__send_message,mcp__claude_ai_Gmail__search_threads,mcp__claude_ai_Gmail__get_thread,mcp__claude_ai_Gmail__create_draft"
      --disallowedTools mcp__github
      --output-format json)
[ -z "${MARKETER_MCP_CONFIG:-}" ] || opts+=(--mcp-config "$MARKETER_MCP_CONFIG")
[ -z "${MARKETER_MAX_BUDGET_USD:-}" ] || opts+=(--max-budget-usd "$MARKETER_MAX_BUDGET_USD")

if [ -n "${AGENT_RUN_DRY_RUN:-}" ]; then printf 'command:  claude'; printf ' %q' "${opts[@]}"; echo; return 0; fi
echo "daily run started $(date -Is), log $LOG" >&2
set +e
claude "${opts[@]}" < /dev/null > "$LOG" 2> "$LOG.err"
rc=$?
set -e
echo "daily run finished rc=$rc $(date -Is)" >&2
return "$rc"
}

main "$@"; exit
