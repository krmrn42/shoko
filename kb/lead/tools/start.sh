#!/usr/bin/env bash
# Starts the team lead's daily run: a new interactive Claude session as the `team-lead`
# agent, in the lead's own worktree, on a fresh branch from origin/main, with the daily
# routine as its first prompt. The routine itself is kb/lead/README.md, "The daily run".
#
# Usage: kb/lead/tools/start.sh [extra claude args]
#   LEAD_BASE=origin/<branch>   start from another ref (default origin/main), for example to
#                               try the structure before its pull request is merged
#   LEAD_PROMPT='...'           replace the first prompt
#   LEAD_DRY_RUN=1              prepare the worktree and print the command; start nothing
set -euo pipefail

# The whole run is one function, so bash has parsed it before git switches branches under this file.
main() {

REPO="/home/data/repos/github.com/krmrn42/shoko"
WORKTREE="$REPO/.claude/worktrees/lead"
BASE="${LEAD_BASE:-origin/main}"
TODAY="$(date +%F)"

for tool in claude git gh; do
  command -v "$tool" >/dev/null || { echo "error: $tool not found in PATH" >&2; exit 1; }
done

git -C "$REPO" fetch origin --prune --quiet
git -C "$REPO" rev-parse --verify --quiet "$BASE^{commit}" >/dev/null \
  || { echo "error: no such ref: $BASE" >&2; exit 1; }

[ -d "$WORKTREE" ] || git -C "$REPO" worktree add --quiet --detach "$WORKTREE" "$BASE"
cd "$WORKTREE"

# A new branch per run, from the base, never from where the last run stopped. Work the last
# run left uncommitted is not touched: the session is told, and deals with it first.
note=""
if [ -n "$(git status --porcelain)" ]; then
  note=" The worktree has uncommitted changes on $(git branch --show-current || true) from an earlier run: deal with them before anything else, and only then branch from $BASE."
else
  branch="lead/run-$TODAY"
  if git show-ref --verify --quiet "refs/heads/$branch"; then branch="$branch-$(date +%H%M)"; fi
  git switch --quiet --no-track -c "$branch" "$BASE"
fi

[ -f .claude/agents/team-lead.md ] || {
  echo "error: $BASE has no .claude/agents/team-lead.md. Merge the pull request that adds it," >&2
  echo "       or set LEAD_BASE to the branch that has it." >&2
  exit 1
}

PROMPT="${LEAD_PROMPT:-Daily run, $TODAY. Read kb/lead/README.md and kb/lead/STATE.md, then carry out the daily run as the team lead, steps 1 to 9. Delegate all real work to the agents. Show me the plan at step 5 and report at step 9.$note}"

cmd=(claude --agent team-lead --name "lead-$TODAY" "$@" "$PROMPT")
if [ -n "${LEAD_DRY_RUN:-}" ]; then
  echo "worktree: $WORKTREE"
  echo "branch:   $(git branch --show-current)"
  printf 'command: '; printf '%q ' "${cmd[@]}"; echo
  exit 0
fi
exec "${cmd[@]}"
}

main "$@"; exit
