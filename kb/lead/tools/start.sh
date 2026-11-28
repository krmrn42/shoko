#!/usr/bin/env bash
# Starts the team lead's daily run: a new interactive Claude session as the `team-lead`
# agent, in the lead's own worktree, with the daily routine as its first prompt. The routine
# itself is kb/lead/README.md, "The daily run".
#
# Usage: kb/lead/tools/start.sh [extra claude args]
#   LEAD_BASE=origin/<branch>   start from another ref (default origin/main), for example to
#                               try the structure before its pull request is merged
#   LEAD_PROMPT='...'           replace the first prompt (the note about earlier work is still added)
#   LEAD_DRY_RUN=1              say what would happen; creates no worktree and no branch and starts no
#                               session. It does set up the lead's GitHub credential (the fetch needs
#                               it), so the lead's app must exist (.claude/tools/agent-github)
#
# Branch rule: a clean worktree whose work is merged gets a new branch lead/run-<UTC date> from
# the base. A worktree with uncommitted changes, or on a lead/run-* branch with commits the base
# does not have, is left exactly as it is, and the session is told to finish that first: two
# runs must never rewrite the lead's memory from two different starting points.
set -euo pipefail

# The whole run is one function, so bash has parsed it before git switches branches under this file.
main() {

REPO="/home/data/repos/github.com/krmrn42/shoko"
WORKTREE="$REPO/.claude/worktrees/lead"
BASE="${LEAD_BASE:-origin/main}"
TODAY="$(date -u +%F)"
DRY="${LEAD_DRY_RUN:-}"

for tool in claude git gh; do
  command -v "$tool" >/dev/null || { echo "error: $tool not found in PATH" >&2; exit 1; }
done

# From here on, git and gh in this process, the session and every agent it runs act as the
# lead's GitHub App only, never the owner (kb/decisions.md D27, .claude/tools/agent-github).
# shellcheck source=../../../.claude/tools/agent-github/env.sh
. "$(dirname "${BASH_SOURCE[0]}")/../../../.claude/tools/agent-github/env.sh"
agent_github_env lead

git -C "$REPO" fetch origin --prune --quiet
git -C "$REPO" rev-parse --verify --quiet "$BASE^{commit}" >/dev/null \
  || { echo "error: no such ref: $BASE" >&2; exit 1; }
# Before anything is created: the agent must exist on the base.
git -C "$REPO" cat-file -e "$BASE:.claude/agents/team-lead.md" 2>/dev/null || {
  echo "error: $BASE has no .claude/agents/team-lead.md. Merge the pull request that adds it," >&2
  echo "       or set LEAD_BASE to the branch that has it." >&2
  exit 1
}

note=""
action=""
if [ ! -e "$WORKTREE" ]; then
  action="create the worktree at $BASE, on a new branch lead/run-$TODAY"
  if [ -z "$DRY" ]; then git -C "$REPO" worktree add --quiet --detach "$WORKTREE" "$BASE"; fi
fi

if [ -e "$WORKTREE" ]; then
  # A stray directory here would make every git command below act on the main checkout.
  top="$(git -C "$WORKTREE" rev-parse --show-toplevel 2>/dev/null || true)"
  [ "$top" = "$WORKTREE" ] || { echo "error: $WORKTREE exists but is not a git worktree of its own (git sees: ${top:-nothing}). Move it away." >&2; exit 1; }
  cd "$WORKTREE"

  cur="$(git branch --show-current)"
  ahead="$(git rev-list --count "$BASE..HEAD")"
  if [ -n "$(git status --porcelain)" ]; then
    action="stay on ${cur:-a detached commit}: uncommitted changes"
    note=" The worktree has uncommitted changes from an earlier run, on ${cur:-a detached commit}: settle them before anything else (commit and finish that run's pull request, or tell me what they are), and only then branch from $BASE."
  elif [ "$ahead" -gt 0 ] && [[ "$cur" == lead/run-* ]]; then
    action="stay on $cur: $ahead commit(s) not in $BASE"
    note=" The earlier run's branch $cur has $ahead commit(s) that $BASE does not have: finish that first (push, pull request, merge), then branch from $BASE for today."
  else
    branch="lead/run-$TODAY"
    if git show-ref --verify --quiet "refs/heads/$branch"; then branch="$branch-$(date -u +%H%M%S)"; fi
    action="${action:-switch to a new branch $branch from $BASE}"
    if [ -z "$DRY" ]; then git switch --quiet --no-track -c "$branch" "$BASE"; fi
  fi
fi

PROMPT="${LEAD_PROMPT:-Daily run, $TODAY (UTC). Read kb/lead/README.md and kb/lead/STATE.md, then carry out the daily run as the team lead, steps 1 to 9. Delegate all real work to the agents. Show me the plan at step 5 and report at step 9.}$note"

# The prompt comes before the extra arguments: after an option that takes several values
# (--add-dir, --allowedTools, --mcp-config) it would be read as one more value.
# --disallowedTools mcp__github: the owner's user-level GitHub MCP server would act as the owner
# (D27). It takes several values, so --name must follow it.
cmd=(claude --agent team-lead --disallowedTools mcp__github --name "lead-$TODAY" "$PROMPT" "$@")
if [ -n "$DRY" ]; then
  echo "worktree: $WORKTREE"
  echo "would:    $action"
  printf 'command:  '; printf '%q ' "${cmd[@]}"; echo
  exit 0
fi
exec "${cmd[@]}"
}

main "$@"; exit
