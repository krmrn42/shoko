# shellcheck shell=bash
# Shared by the agent-github tools. Sourced, not run. See README.md.
# Rules: never print a secret, never put one on a command line (it shows in `ps`):
# secrets go to curl through a private temp file.

AG_REPO_OWNER="krmrn42"
AG_REPO_NAME="shoko"
AG_API="https://api.github.com"
AG_CONFIG_ROOT="${XDG_CONFIG_HOME:-$HOME/.config}/shoko-agents"
AG_RUN_ROOT="${XDG_RUNTIME_DIR:-$HOME/.cache}/shoko-agents"

ag_die() { printf 'agent-github: error: %s\n' "$*" >&2; exit 1; }

ag_need() { local c; for c in "$@"; do command -v "$c" >/dev/null 2>&1 || ag_die "required command not found: $c"; done; }

ag_role_ok() { case "${1:-}" in lead|marketer|reviewer) ;; *) ag_die "role must be lead, marketer or reviewer, got '${1:-}'" ;; esac; }

# ag_paths ROLE: sets AG_CONF (key and app.json, persistent) and AG_RUN (token, gh dir, gitconfig; tmpfs)
ag_paths() {
  ag_role_ok "$1"
  AG_ROLE="$1"
  AG_CONF="$AG_CONFIG_ROOT/$1"
  AG_RUN="$AG_RUN_ROOT/$1"
}

# ag_private_dir DIR: create with mode 700, refuse one that others can read
ag_private_dir() {
  ( umask 077; mkdir -p "$1" )
  chmod 700 "$1"
}

# ag_app_field NAME: a field of app.json (no secrets in that file)
ag_app_field() {
  [ -r "$AG_CONF/app.json" ] || ag_die "no app for role '$AG_ROLE': $AG_CONF/app.json is missing. Create it with .claude/tools/agent-github/create-app.py $AG_ROLE"
  jq -er --arg k "$1" '.[$k]' "$AG_CONF/app.json" || ag_die "app.json has no $1"
}

# ag_curl METHOD URL BEARER [BODY_JSON]: response body on stdout; fails loudly on HTTP >= 400
ag_curl() {
  local method="$1" url="$2" bearer="$3" body="${4:-}" tmp code
  tmp="$(umask 077; mktemp -d)"
  {
    printf 'url = "%s"\nrequest = "%s"\nsilent\nshow-error\nmax-time = 30\n' "$url" "$method"
    printf 'header = "Accept: application/vnd.github+json"\n'
    printf 'header = "X-GitHub-Api-Version: 2022-11-28"\n'
    printf 'header = "User-Agent: shoko-agent-github"\n'
    printf 'header = "Authorization: Bearer %s"\n' "$bearer"
    if [ -n "$body" ]; then
      printf '%s' "$body" > "$tmp/body"
      printf 'header = "Content-Type: application/json"\ndata-binary = "@%s"\n' "$tmp/body"
    fi
  } > "$tmp/cfg"
  code="$(curl --config "$tmp/cfg" -o "$tmp/out" -w '%{http_code}' || true)"
  case "$code" in
    2??) cat "$tmp/out"; rm -rf "$tmp" ;;
    *) printf 'agent-github: error: HTTP %s from %s %s\n' "${code:-000 (no response)}" "$method" "${url%%\?*}" >&2
       if [ -s "$tmp/out" ]; then head -c 400 "$tmp/out" >&2; printf '\n' >&2; fi
       rm -rf "$tmp"; return 1 ;;
  esac
}
