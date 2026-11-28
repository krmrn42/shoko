# shellcheck shell=bash
# Sourced by an agent's launcher, then: agent_github_env ROLE   (ROLE: lead or marketer)
# Gives the process, and so the Claude session it execs and every subagent, the agent's own
# GitHub App credential and nothing else for github.com:
#   - gh: its own GH_CONFIG_DIR whose hosts.yml holds the app token, rewritten every minute by a
#     background refresher while the launcher's PID lives (exec keeps the PID). The owner's
#     keyring token is never read: gh looks only in GH_CONFIG_DIR, and GH_TOKEN is unset.
#   - git: its own GIT_CONFIG_GLOBAL (system config off) with the bot's identity, github.com over
#     HTTPS through a credential helper that mints the token, and SSH refused.
# The tools are copied to the runtime dir first, so a branch switch in the worktree cannot take
# the credential helper away in the middle of a session. Fails before the session starts if any
# of it does not work. See README.md.

agent_github_env() {
  local src; src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  # shellcheck source=lib.sh
  . "$src/lib.sh"
  ag_need git gh curl jq openssl flock
  ag_paths "${1:-}"
  # The reviewer's app approves through review.sh only; no session ever runs as it (D28).
  [ "$AG_ROLE" != reviewer ] || ag_die "the reviewer role is not a session environment; use review.sh"
  local login email bin
  login="$(ag_app_field bot_login)"; email="$(ag_app_field bot_email)"
  ag_private_dir "$AG_RUN"; bin="$AG_RUN/bin"; ag_private_dir "$bin"
  # Every shared runtime file is written to a temp name and renamed, so a running session of the
  # same role never reads a half-written gitconfig or script (review L2).
  local f
  for f in lib.sh token.sh git-credential.sh; do
    cp -f "$src/$f" "$bin/.$f.new"; chmod 700 "$bin/.$f.new"; mv -f "$bin/.$f.new" "$bin/$f"
  done

  ( umask 077; cat > "$AG_RUN/.gitconfig.new" <<EOF
# Written by .claude/tools/agent-github/env.sh for the $AG_ROLE agent. Rewritten at each launch.
[user]
	name = $login
	email = $email
[init]
	defaultBranch = main
[url "https://github.com/"]
	insteadOf = git@github.com:
	insteadOf = ssh://git@github.com/
[credential]
	helper =
[credential "https://github.com"]
	helper = "!'$bin/git-credential.sh' $AG_ROLE"
[core]
	sshCommand = "sh -c 'echo agent-github: SSH is off in agent sessions, github.com goes over HTTPS with the app token >&2; exit 1'"
[ssh]
	variant = ssh
EOF
  )
  mv -f "$AG_RUN/.gitconfig.new" "$AG_RUN/gitconfig"

  unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN GH_HOST \
        SSH_AUTH_SOCK SSH_AGENT_PID GIT_SSH GIT_SSH_COMMAND GIT_ASKPASS SSH_ASKPASS \
        GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT
  export GIT_CONFIG_GLOBAL="$AG_RUN/gitconfig" GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
  export GH_CONFIG_DIR="$AG_RUN/gh" GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1
  export SHOKO_AGENT_ROLE="$AG_ROLE" SHOKO_AGENT_GITHUB="$login"
  # gh falls back to the system keyring (Secret Service over D-Bus, not scoped by GH_CONFIG_DIR),
  # where the owner's login lives, whenever hosts.yml has no token. No session bus, no fallback
  # (review H1). Claude Code keeps its own login in ~/.claude/.credentials.json, not the keyring.
  export DBUS_SESSION_BUS_ADDRESS="unix:path=/nonexistent/agent-github-no-session-bus"

  "$bin/token.sh" write-gh "$AG_ROLE"
  gh api "repos/$AG_REPO_OWNER/$AG_REPO_NAME" --jq .full_name >/dev/null \
    || ag_die "gh cannot read $AG_REPO_OWNER/$AG_REPO_NAME as $login"
  git ls-remote --heads "https://github.com/$AG_REPO_OWNER/$AG_REPO_NAME.git" main >/dev/null \
    || ag_die "git cannot reach $AG_REPO_OWNER/$AG_REPO_NAME as $login"

  nohup "$bin/token.sh" refresh-gh "$AG_ROLE" "$$" >>"$AG_RUN/refresh.log" 2>&1 </dev/null &
  disown
  printf 'agent-github: %s acts on GitHub as %s\n' "$AG_ROLE" "$login" >&2
}
