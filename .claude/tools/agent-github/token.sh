#!/usr/bin/env bash
# An agent's GitHub App installation token for krmrn42/shoko. See README.md.
# Usage:
#   token.sh token ROLE              the token on stdout (cached; a new one when < 45 min are left)
#   token.sh write-gh ROLE           write the token into the agent's private gh hosts.yml
#   token.sh refresh-gh ROLE PID     every minute while PID lives: write-gh (run in the background)
# ROLE is lead, marketer or reviewer. The token is limited to krmrn42/shoko and to the app's permissions.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
ag_need curl jq openssl flock date

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# A JWT for the app, valid 8 minutes (GitHub allows 10; the margin absorbs a fast local clock).
make_jwt() {
  local iss now h p
  iss="$(ag_app_field client_id)"
  [ -r "$AG_CONF/app.pem" ] || ag_die "private key not readable: $AG_CONF/app.pem"
  now="$(date +%s)"
  h="$(printf '{"alg":"RS256","typ":"JWT"}' | b64url)"
  p="$(jq -nc --arg iss "$iss" --argjson iat "$((now-60))" --argjson exp "$((now+480))" '{iat:$iat,exp:$exp,iss:$iss}' | b64url)"
  printf '%s.%s.%s' "$h" "$p" "$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -sign "$AG_CONF/app.pem" | b64url)"
}

# Every step returns explicitly: callers run this on the left of `||`, where bash ignores set -e.
mint() {
  local jwt inst resp
  jwt="$(make_jwt)" || return 1
  inst="$(ag_curl GET "$AG_API/repos/$AG_REPO_OWNER/$AG_REPO_NAME/installation" "$jwt" | jq -er .id)" \
    || ag_die "could not look up the installation of $(ag_app_field slug) on $AG_REPO_OWNER/$AG_REPO_NAME (the HTTP error is above). HTTP 404: install it at https://github.com/apps/$(ag_app_field slug)/installations/new. HTTP 401: check the key, the client id and the clock"
  # The reviewer's app holds Contents write only so that its approvals count (README.md); its
  # tokens are cut down to what a review needs, so none of them can push.
  local body
  if [ "$AG_ROLE" = reviewer ]; then
    body="$(jq -nc --arg r "$AG_REPO_NAME" '{repositories: [$r], permissions: {pull_requests: "write", contents: "read", metadata: "read"}}')"
  else
    body="$(jq -nc --arg r "$AG_REPO_NAME" '{repositories: [$r]}')"
  fi
  resp="$(ag_curl POST "$AG_API/app/installations/$inst/access_tokens" "$jwt" "$body")" || return 1
  jq -e 'select((.token|type)=="string" and (.expires_at|type)=="string") | {token, expires_at, permissions}' <<<"$resp" || return 1
}

# Prints the token. Cached (mode 600) under a lock so parallel calls mint once. A token is reused only
# while more than 45 minutes are left, so one long gh call (gh run watch, up to 40 minutes) outlives it.
token() {
  ag_private_dir "$AG_RUN"
  local cache="$AG_RUN/token.json" exp now
  exec 9>"$AG_RUN/token.lock"
  flock -w 60 9 || ag_die "token lock busy"
  now="$(date +%s)"
  if [ -s "$cache" ]; then
    exp="$(date -d "$(jq -r .expires_at "$cache")" +%s 2>/dev/null || echo 0)"
    if [ $((exp - now)) -gt 2700 ]; then jq -r .token "$cache"; return 0; fi
  fi
  ( umask 077; mint > "$cache.new" ) || { rm -f "$cache.new"; ag_die "could not mint a token for $AG_ROLE"; }
  mv -f "$cache.new" "$cache"
  jq -r .token "$cache"
}

write_gh() {
  local dir="$AG_RUN/gh" tok login
  ag_private_dir "$dir"
  # Never write anything but an app installation token: an empty oauth_token makes gh fall back to
  # the system keyring, the owner's login (review H1). On failure the previous token stays.
  tok="$(token)" || return 1
  case "$tok" in ghs_?*) ;; *) printf 'agent-github: %s: minted value is not an installation token\n' "$AG_ROLE" >&2; return 1 ;; esac
  login="$(ag_app_field bot_login)" || return 1
  ( umask 077
    printf 'github.com:\n    oauth_token: %s\n    user: %s\n    git_protocol: https\n' "$tok" "$login" > "$dir/hosts.yml.new" )
  mv -f "$dir/hosts.yml.new" "$dir/hosts.yml"
  [ -s "$dir/config.yml" ] || ( umask 077; printf 'git_protocol: https\nprompt: disabled\n' > "$dir/config.yml" )
}

mode="${1:-}"; ag_paths "${2:-}"
case "$mode" in
  token) token ;;
  write-gh) write_gh ;;
  refresh-gh)
    pid="${3:-}"; [ -n "$pid" ] || ag_die "usage: token.sh refresh-gh ROLE PID"
    while kill -0 "$pid" 2>/dev/null; do
      # write_gh returns non-zero on any failure and then leaves hosts.yml as it was.
      write_gh || printf 'agent-github: %s: refresh failed at %s, previous token kept\n' "$AG_ROLE" "$(date -Is)" >&2
      sleep 60
    done
    ;;
  *) ag_die "usage: token.sh {token|write-gh|refresh-gh} ROLE [PID]" ;;
esac
