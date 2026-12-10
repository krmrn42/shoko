# shellcheck shell=bash
# Sourced by every agent launcher: kb/lead/tools/start.sh, kb/marketing/tools/start.sh,
# kb/marketing/tools/daily-run.sh. Every agent session starts the same way (kb/decisions.md D30):
#
#   1. the agent's GitHub App credential (.claude/tools/agent-github, D27);
#   2. a lock: one session per agent at a time;
#   3. git fetch, then a new worktree at the agent's fixed path, on a new branch from the remote
#      tip of main. Work of the previous session that is not on GitHub is moved aside, unchanged;
#   4. exec of the new worktree's copy of the launcher, so the launcher, the agent definition and
#      the instructions that run are always the merged ones, whatever copy was started;
#   5. the launcher, now in the new worktree, starts claude with that agent's own arguments,
#      including the MCP server of its own Zulip bot (agent_run_zulip, D35).
#
# Launcher environment: AGENT_RUN_BASE (default origin/main) starts from another ref, for example to
# try a branch before its pull request merges; AGENT_RUN_DRY_RUN=1 says what would happen and
# changes nothing (it does set up the credential: the fetch needs it).

# agent_run_profile AGENT: sets AR_ROLE (GitHub App role), AR_DIR (worktree directory name),
# AR_PREFIX (branch prefix), AR_ZULIP_BOT (the agent's Zulip bot: its zuliprc is
# ~/.config/shoko/<bot>.zuliprc) and AR_ZULIP_CHANNEL (the one channel it reads and writes, D35).
# One row per agent that runs as a session of its own.
agent_run_profile() {
  case "$1" in
    team-lead) AR_ROLE=lead;     AR_DIR=lead;      AR_PREFIX=lead;      AR_ZULIP_BOT=shoko-team-lead; AR_ZULIP_CHANNEL=lead ;;
    marketer)  AR_ROLE=marketer; AR_DIR=marketing; AR_PREFIX=marketing; AR_ZULIP_BOT=shoko-marketer;  AR_ZULIP_CHANNEL=marketer ;;
    *) echo "error: no agent-run profile for '$1'" >&2; return 1 ;;
  esac
}

# agent_run_zulip: the agent's own Zulip bot (kb/decisions.md D35). Call it after agent_run_start.
# Sets AGENT_RUN_ZULIP to a --mcp-config JSON string with one server, `zulip`, that acts as the
# agent's bot and reads and writes only the agent's channel. A session started without a launcher
# gets no such server, so it has no Zulip identity at all.
# When the server cannot be set up, AGENT_RUN_ZULIP is empty and AGENT_RUN_NOTE says why, so the
# session knows it cannot reach the owner on Zulip; the session still starts.
agent_run_zulip() {
  local rc="$HOME/.config/shoko/$AR_ZULIP_BOT.zuliprc" bin logdir why=""
  AGENT_RUN_ZULIP=""
  bin="$(command -v zulipmcp || true)"
  [ -n "$bin" ] || bin="$HOME/.local/bin/zulipmcp"
  logdir="${XDG_STATE_HOME:-$HOME/.local/state}/shoko-zulipmcp"
  if [ ! -x "$bin" ]; then
    why="zulipmcp is not installed; kb/decisions.md D35 says how"
  elif [ ! -r "$rc" ]; then
    why="the bot's zuliprc is missing: ~/.config/shoko/$AR_ZULIP_BOT.zuliprc"
  elif [[ "$bin$rc$logdir" == *[\"\\]* ]]; then
    why="a path holds a quote or a backslash, which this launcher does not escape into JSON"
  fi
  if [ -n "$why" ]; then
    echo "warning: no Zulip this session: $why" >&2
    AGENT_RUN_NOTE="$AGENT_RUN_NOTE Zulip is not available this session: $why. You cannot message the owner on Zulip; say so in your report."
    export AGENT_RUN_NOTE
    return 0
  fi
  # zulipmcp logs tool calls with channel, topic and message length, not message text (read at 153cd47).
  [ -n "${AGENT_RUN_DRY_RUN:-}" ] || { mkdir -p "$logdir"; chmod 700 "$logdir"; }
  # An empty BOT_ALLOWED_WRITE_STREAMS would allow writing to every channel; it is never empty here.
  printf -v AGENT_RUN_ZULIP '{"mcpServers":{"zulip":{"type":"stdio","command":"%s","args":[],"env":{"ZULIP_RC_PATH":"%s","BOT_ALLOWED_PRIVATE_STREAMS":"%s","BOT_ALLOWED_WRITE_STREAMS":"%s","ZULIPMCP_TIMEZONE":"UTC","ZULIPMCP_LOG_DIR":"%s"}}}}' \
    "$bin" "$rc" "$AR_ZULIP_CHANNEL" "$AR_ZULIP_CHANNEL" "$logdir"
}

# agent_run_start AGENT LAUNCHER [launcher args...]
# LAUNCHER is the launcher's path from the repository root, e.g. kb/lead/tools/start.sh.
# In the copy that was started it does steps 1 to 4 and never returns (exec). In the new
# worktree's copy it returns with the working directory in the worktree and these set:
#   AGENT_RUN_WORKTREE, AGENT_RUN_BRANCH, AGENT_RUN_NOTE (empty, or a sentence for the first prompt),
#   AGENT_RUN_DRY_RUN (non-empty: print the claude command instead of running it; see agent_run_exec).
agent_run_start() {
  local agent="$1" launcher="$2"; shift 2
  agent_run_profile "$agent"
  local here repo wt
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  repo="$(dirname "$(git -C "$here" rev-parse --path-format=absolute --git-common-dir)")"
  wt="$repo/.claude/worktrees/$AR_DIR"

  # Stage 2, the new worktree's copy: exec keeps the PID, so a launcher started from inside an
  # agent session (another PID) is a new start, and meets the lock.
  if [ "${AGENT_RUN_EXEC_PID:-}" = "$$" ] && [ "${AGENT_RUN_WORKTREE:-}" = "$wt" ]; then
    cd "$wt"; return 0
  fi

  local tool; for tool in claude git gh flock; do
    command -v "$tool" >/dev/null || { echo "error: $tool not found in PATH" >&2; return 1; }
  done

  # 1. From here on git and gh, in this process and everything it starts, act as the agent's app.
  # shellcheck source=../agent-github/env.sh
  . "$here/../agent-github/env.sh"
  agent_github_env "$AR_ROLE"

  local base="${AGENT_RUN_BASE:-origin/main}"
  # 2. The lock is held on fd 9 by this process and, through exec, by claude and its children.
  #    Opened after agent_github_env, so the token refresher it starts does not hold it.
  if [ -z "${AGENT_RUN_DRY_RUN:-}" ]; then
    local lockdir="${XDG_STATE_HOME:-$HOME/.local/state}/shoko-agent-run"
    mkdir -p "$lockdir"; chmod 700 "$lockdir"
    exec 9>>"$lockdir/$agent.lock"
    flock -n 9 || { echo "error: another $agent session is running (lock: $lockdir/$agent.lock)" >&2; return 1; }
  fi

  # 3.
  git -C "$repo" fetch --quiet origin
  git -C "$repo" rev-parse --verify --quiet "$base^{commit}" >/dev/null || { echo "error: no such ref: $base" >&2; return 1; }
  git -C "$repo" cat-file -e "$base:.claude/agents/$agent.md" 2>/dev/null \
    || { echo "error: $base has no .claude/agents/$agent.md" >&2; return 1; }
  git -C "$repo" cat-file -e "$base:$launcher" 2>/dev/null \
    || { echo "error: $base has no $launcher" >&2; return 1; }
  agent_run_fresh_worktree "$repo" "$wt" "$AR_PREFIX" "$base"
  export AGENT_RUN_WORKTREE="$wt" AGENT_RUN_BRANCH="$AR_BRANCH" AGENT_RUN_NOTE="$AR_NOTE"

  # Nothing changed in a dry run, so there is no new copy to exec: the caller prints its command.
  [ -z "${AGENT_RUN_DRY_RUN:-}" ] || return 0
  # 4.
  export AGENT_RUN_EXEC_PID="$$"
  exec "$wt/$launcher" "$@"
}

# agent_run_fresh_worktree REPO WORKTREE PREFIX BASE: replaces WORKTREE with a new worktree on a new
# branch PREFIX/run-YYYY-MM-DD (UTC) from BASE. The old worktree is removed when nothing in it can
# be lost: clean, and its HEAD is on GitHub, on a remote branch or as the head of a merged pull
# request (merged branches are deleted, and a squash merge leaves the branch's own commits off
# main). Otherwise it is moved aside, unchanged, to WORKTREE-<time>.
# Sets AR_BRANCH and AR_NOTE. With AGENT_RUN_DRY_RUN it only says what it would do.
agent_run_fresh_worktree() {
  local repo="$1" wt="$2" prefix="$3" base="$4" dry="${AGENT_RUN_DRY_RUN:-}"
  local top cur head reason="" aside stem k=1 branch stamp n=1
  AR_NOTE=""; AR_BRANCH=""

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
      stem="$wt-$(date +%Y%m%d-%H%M%S)"; aside="$stem"
      while [ -e "$aside" ]; do k=$((k + 1)); aside="$stem-$k"; done
      AR_NOTE=" The previous session's worktree had $reason, on ${cur:-a detached $head}. It was moved, unchanged, to $aside: finish that work (commit, push, pull request) or record why not, then remove it with git worktree remove."
      if [ -n "$dry" ]; then
        echo "would:    move $wt aside to $aside ($reason)" >&2
      else
        git -C "$repo" worktree move "$wt" "$aside"
        echo "agent-run: moved the previous worktree aside to $aside ($reason)" >&2
      fi
    elif [ -n "$dry" ]; then
      echo "would:    remove $wt (clean, $head is on GitHub)" >&2
    else
      git -C "$repo" worktree remove "$wt"
    fi
  fi

  # A second session on the same day gets the time as a suffix, and a counter if even that is taken.
  branch="$prefix/run-$(date -u +%F)"
  if git -C "$repo" show-ref --verify --quiet "refs/heads/$branch"; then
    stamp="$branch-$(date -u +%H%M%S)"; branch="$stamp"
    while git -C "$repo" show-ref --verify --quiet "refs/heads/$branch"; do n=$((n + 1)); branch="$stamp-$n"; done
  fi
  AR_BRANCH="$branch"
  if [ -n "$dry" ]; then
    echo "would:    create $wt on a new branch $branch from $base ($(git -C "$repo" rev-parse --short "$base"))" >&2
    return 0
  fi
  git -C "$repo" worktree add --quiet --no-track -b "$branch" "$wt" "$base"
  echo "agent-run: $wt is on $branch at $base $(git -C "$wt" rev-parse --short HEAD)" >&2
}

# agent_run_exec CMD...: execs the session's command, or with AGENT_RUN_DRY_RUN prints it.
agent_run_exec() {
  if [ -n "${AGENT_RUN_DRY_RUN:-}" ]; then
    printf 'command:  '; printf '%q ' "$@"; echo
    exit 0
  fi
  exec "$@"
}
