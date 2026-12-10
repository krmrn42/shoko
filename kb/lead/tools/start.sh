#!/usr/bin/env bash
# Starts the team lead's daily run: a new interactive Claude session as the `team-lead` agent, in a
# new worktree on a new branch from the remote tip of main, with the daily routine as its first
# prompt. The routine itself is kb/lead/README.md, "The daily run". How every agent session
# starts: .claude/tools/agent-run/lib.sh (kb/decisions.md D30).
#
# Usage: kb/lead/tools/start.sh [extra claude args]   (any copy: it runs main's copy of itself)
#   LEAD_BASE=origin/<branch>   start from another ref (default origin/main), for example to
#                               try the structure before its pull request is merged
#   LEAD_PROMPT='...'           replace the first prompt (the note about earlier work is still added)
#   LEAD_DRY_RUN=1              say what would happen; changes no worktree and starts no session.
#                               It does set up the lead's GitHub credential (the fetch needs it)
set -euo pipefail

# The whole run is one function, so bash has parsed it before its worktree is replaced.
main() {
export AGENT_RUN_BASE="${LEAD_BASE:-${AGENT_RUN_BASE:-}}" AGENT_RUN_DRY_RUN="${LEAD_DRY_RUN:-${AGENT_RUN_DRY_RUN:-}}"
# shellcheck source=../../../.claude/tools/agent-run/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/../../../.claude/tools/agent-run/lib.sh"
agent_run_start team-lead kb/lead/tools/start.sh "$@"
agent_run_zulip
zulip=()
[ -z "$AGENT_RUN_ZULIP" ] || zulip=(--mcp-config "$AGENT_RUN_ZULIP")

TODAY="$(date -u +%F)"
PROMPT="${LEAD_PROMPT:-Daily run, $TODAY (UTC). Read kb/lead/README.md and kb/lead/STATE.md, then carry out the daily run as the team lead, steps 1 to 9. Delegate all real work to the agents. Show me the plan at step 5 and report at step 9.} You are on a new branch, $AGENT_RUN_BRANCH, from the latest ${AGENT_RUN_BASE:-origin/main}.$AGENT_RUN_NOTE"

# The prompt comes before the extra arguments: after an option that takes several values
# (--add-dir, --allowedTools, --mcp-config) it would be read as one more value.
# --disallowedTools mcp__github: the owner's user-level GitHub MCP server would act as the owner
# (D27). It takes several values, so --name must follow it.
# --mcp-config: the lead's own Zulip bot, channel `lead` (D35). It also takes several values, so
# --disallowedTools follows it. Never add --strict-mcp-config: it also drops the Zulip servers in
# the frontmatter of `release` and `watch`.
agent_run_exec claude --agent team-lead "${zulip[@]}" --disallowedTools mcp__github --name "lead-$TODAY" "$PROMPT" "$@"
}

main "$@"; exit
