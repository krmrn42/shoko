#!/usr/bin/env bash
# Unattended daily run of the marketer, for a systemd user timer or cron (see README).
# The prompt lives here; kb/marketing/README.md, "Scheduling", describes the timer.
#
# Two stages (#236). Stage 1 runs from whichever copy systemd starts (the previous run's
# worktree): it sets up the GitHub credential, takes the marketer's lock, replaces the worktree
# with a new one on a new branch from the latest origin/main (tools/worktree.sh), and execs that
# worktree's copy of this script. Stage 2 is that copy: it starts claude there. So the script,
# its allowlist and the agent definition that run are always the ones merged on main.
set -euo pipefail

# The whole run is one function, so bash has parsed it before stage 1 removes this file's worktree.
main() {

REPO="/home/data/repos/github.com/krmrn42/shoko"
WORKTREE="$REPO/.claude/worktrees/marketing"
export SHOKO_MARKETING_ENV="${SHOKO_MARKETING_ENV:-$REPO/.env.marketing}"
LOGDIR="${XDG_STATE_HOME:-$HOME/.local/state}/shoko-marketing"
mkdir -p "$LOGDIR"; chmod 700 "$LOGDIR"

command -v claude >/dev/null || { echo "error: claude not found in PATH (set PATH in the unit)" >&2; exit 1; }
[ -f "$SHOKO_MARKETING_ENV" ] || { echo "error: env file not found: $SHOKO_MARKETING_ENV" >&2; exit 1; }

# The Gmail connector needs the claude.ai subscription login. Per the MCP docs, connectors are NOT
# loaded when ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, apiKeyHelper, or CLAUDE_CODE_OAUTH_TOKEN
# (from `claude setup-token`) is active, and --bare skips MCP discovery and OAuth login. So refuse them.
for v in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN; do
  [ -z "${!v:-}" ] || { echo "error: $v is set; it would disable the claude.ai Gmail connector. Unset it." >&2; exit 1; }
done

if [ "${MARKETER_RUN_WORKTREE:-}" != "$WORKTREE" ]; then
  # Stage 1. git and gh in the run act as the marketer's GitHub App only (kb/decisions.md D27):
  # no SSH agent or keyring is needed under systemd, and the run stops here, before any work, if
  # the credential does not work (N-21). The exported credential and the lock on fd 9 carry over
  # the exec below (exec keeps the PID the token refresher watches).
  # shellcheck source=../../../.claude/tools/agent-github/env.sh
  . "$(dirname "${BASH_SOURCE[0]}")/../../../.claude/tools/agent-github/env.sh"
  agent_github_env marketer
  # shellcheck source=worktree.sh
  . "$(dirname "${BASH_SOURCE[0]}")/worktree.sh"
  marketing_lock "$LOGDIR/session.lock"
  marketing_fresh_worktree "$REPO" "$WORKTREE"
  export MARKETER_RUN_WORKTREE="$WORKTREE" MARKETER_RUN_BRANCH="$MW_BRANCH" MARKETER_RUN_NOTE="$MW_NOTE"
  exec "$WORKTREE/kb/marketing/tools/daily-run.sh" "$@"
fi

# Stage 2: this file is the copy in the new worktree.
LOG="$LOGDIR/run-$(date +%F-%H%M).json"
cd "$WORKTREE"

# MARKETER_PROMPT overrides the prompt (used for a smoke test of the flags).
PROMPT="${MARKETER_PROMPT:-}"
[ -n "$PROMPT" ] || PROMPT="Daily marketing run. Read .claude/agents/marketer.md and kb/marketing/README.md in the worktree $WORKTREE, then execute the daily run loop as the marketer. Delegate all real work to subagents (sonnet, opus or haiku). The worktree is already on a new branch, ${MARKETER_RUN_BRANCH:-unknown}, from the latest origin/main.${MARKETER_RUN_NOTE:-}"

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

echo "daily run started $(date -Is), log $LOG" >&2
set +e
claude "${opts[@]}" < /dev/null > "$LOG" 2> "$LOG.err"
rc=$?
set -e
echo "daily run finished rc=$rc $(date -Is)" >&2
return "$rc"
}

main "$@"; exit
