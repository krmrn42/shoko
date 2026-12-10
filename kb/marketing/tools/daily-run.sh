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

# The run uses no claude.ai connector since the owner is messaged on Zulip, a local MCP server
# (D35), so it may run under `claude setup-token` (CLAUDE_CODE_OAUTH_TOKEN). Never --bare: it skips
# MCP servers.

# shellcheck source=../../../.claude/tools/agent-run/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/../../../.claude/tools/agent-run/lib.sh"
agent_run_start marketer kb/marketing/tools/daily-run.sh "$@"
agent_run_zulip
LOG="$LOGDIR/run-$(date +%F-%H%M).json"

# MARKETER_PROMPT overrides the prompt (used for a smoke test of the flags).
PROMPT="${MARKETER_PROMPT:-}"
[ -n "$PROMPT" ] || PROMPT="Daily marketing run. Read .claude/agents/marketer.md and kb/marketing/README.md in the worktree $AGENT_RUN_WORKTREE, then execute the daily run loop as the marketer. Delegate all real work to subagents (sonnet, opus or haiku). The worktree is already on a new branch, $AGENT_RUN_BRANCH, from the latest ${AGENT_RUN_BASE:-origin/main}.$AGENT_RUN_NOTE"

# --permission-mode dontAsk: "denies every call that would otherwise prompt" except what --allowedTools or
# permissions.allow rules allow. --permission-prompts none: nobody can answer prompts (v2.1.259+).
# NOT VERIFIED: that this allowlist is enough for the full daily loop; read the first logs and extend it.
# The Zulip tools are the marketer's own bot's, limited to channel `marketer` (D35): it posts and
# reads replies, and never waits for one (no listen), since nobody is there to answer in time.
opts=(-p "$PROMPT" --agent marketer --name "marketer-daily-$(date +%F)"
      --permission-mode dontAsk --permission-prompts none
      --allowedTools "ToolSearch,Read,Write,Edit,Glob,Grep,Agent,WebFetch,WebSearch,Bash(git *),Bash(gh pr *),Bash(gh issue *),Bash(gh label list*),Bash(gh run *),Bash(./kb/marketing/tools/*),Bash(kb/marketing/tools/*),mcp__zulip__send_message,mcp__zulip__get_messages,mcp__zulip__get_stream_topics,mcp__zulip__get_message_link"
      --disallowedTools mcp__github
      --output-format json)
cfg=()
[ -z "$AGENT_RUN_ZULIP" ] || cfg+=("$AGENT_RUN_ZULIP")
[ -z "${MARKETER_MCP_CONFIG:-}" ] || cfg+=("$MARKETER_MCP_CONFIG")
[ ${#cfg[@]} -eq 0 ] || opts+=(--mcp-config "${cfg[@]}")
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
