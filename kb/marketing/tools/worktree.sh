# shellcheck shell=bash
# Sourced by daily-run.sh and start.sh, after agent_github_env marketer (git and gh must already
# act as the marketer's app). Every marketer session starts in a new worktree on a new branch from
# the latest origin/main, so the agent, its instructions and the launch scripts are always the
# merged ones, and nobody has to move the worktree by hand (#236).

# marketing_lock LOCKFILE: holds an exclusive lock on fd 9 for the life of this process and of
# everything it execs or starts (claude and its children inherit the fd). A second marketer
# session refuses to start rather than replace a worktree another session is working in.
marketing_lock() {
  exec 9>>"$1"
  flock -n 9 || { echo "error: another marketer session is running (lock: $1)" >&2; return 1; }
}

# marketing_fresh_worktree REPO WORKTREE: replaces WORKTREE with a new worktree on a new branch
# marketing/run-YYYY-MM-DD from origin/main. The old worktree is removed when nothing in it can be
# lost: clean, and its commits are on GitHub (a remote branch, or the head of a merged PR, because
# merged branches are deleted). Otherwise it is moved aside unchanged.
# Sets MW_BRANCH (the new branch) and MW_NOTE (empty, or a sentence for the session's prompt).
marketing_fresh_worktree() {
  local repo="$1" wt="$2" top cur head reason="" aside branch
  MW_NOTE=""; MW_BRANCH=""
  # No --prune: remote-tracking refs of merged run branches keep counting as "on GitHub".
  git -C "$repo" fetch --quiet origin

  if [ -e "$wt" ]; then
    # A stray directory here would make the git commands below act on the main checkout.
    top="$(git -C "$wt" rev-parse --show-toplevel 2>/dev/null || true)"
    [ "$top" = "$wt" ] || { echo "error: $wt exists but is not a git worktree of its own (git sees: ${top:-nothing}). Move it away." >&2; return 1; }
    cur="$(git -C "$wt" branch --show-current)"
    head="$(git -C "$wt" rev-parse HEAD)"
    if [ -n "$(git -C "$wt" status --porcelain)" ]; then
      reason="uncommitted changes"
    elif [ "$(git -C "$wt" rev-list --count HEAD --not --remotes=origin)" -gt 0 ]; then
      if [ -z "$cur" ] || ! (cd "$repo" && gh pr list --head "$cur" --state merged \
             --json headRefOid --jq '.[].headRefOid') | grep -qx "$head"; then
        reason="commits that are not on GitHub"
      fi
    fi
    if [ -n "$reason" ]; then
      # Never an existing path: git would move the worktree into it.
      local stem k=1
      stem="$wt-$(date +%Y%m%d-%H%M%S)"; aside="$stem"
      while [ -e "$aside" ]; do k=$((k + 1)); aside="$stem-$k"; done
      git -C "$repo" worktree move "$wt" "$aside"
      MW_NOTE=" The previous session's worktree had $reason, on ${cur:-a detached $head}. It was moved, unchanged, to $aside: finish that work (commit, push, pull request) or record why not, then remove it with git worktree remove."
      echo "marketing: moved the previous worktree aside to $aside ($reason)" >&2
    else
      git -C "$repo" worktree remove "$wt"
    fi
  fi

  # A second session on the same day gets the time as a suffix, and a counter if even that is taken.
  local base n=1
  base="marketing/run-$(date +%F)"; branch="$base"
  if git -C "$repo" show-ref --verify --quiet "refs/heads/$branch"; then base="$base-$(date +%H%M%S)"; branch="$base"; fi
  while git -C "$repo" show-ref --verify --quiet "refs/heads/$branch"; do n=$((n + 1)); branch="$base-$n"; done
  git -C "$repo" worktree add --quiet --no-track -b "$branch" "$wt" origin/main
  MW_BRANCH="$branch"
  echo "marketing: $wt is on $branch at origin/main $(git -C "$wt" rev-parse --short HEAD)" >&2
}
