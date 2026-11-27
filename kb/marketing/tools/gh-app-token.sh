#!/usr/bin/env bash
# GitHub App "stillshoko-bot": mint an installation access token, or show what the app is.
# Usage:
#   gh-app-token.sh token <owner> [--dry-run]   prints an installation token (valid ~1h) on stdout
#                                                use: GH_TOKEN=$(gh-app-token.sh token stillshoko) gh ...
#   gh-app-token.sh whoami [--dry-run]           app slug, id, permissions, events, installations + repos
# Needs in the env file: GITHUB_APP_ID (or GITHUB_APP_CLIENT_ID), GITHUB_APP_KEY_PATH
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
need curl jq openssl

API="https://api.github.com"
DRY=0; args=()
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; *) args+=("$a") ;; esac; done
mode="${args[0]:-}"

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

make_jwt() {
  local iss now h p sig
  iss="${GITHUB_APP_CLIENT_ID:-$GITHUB_APP_ID}"
  now="$(date +%s)"
  h="$(printf '{"alg":"RS256","typ":"JWT"}' | b64url)"
  p="$(jq -nc --arg iss "$iss" --argjson iat "$((now-60))" --argjson exp "$((now+540))" \
        '{iat:$iat,exp:$exp,iss:$iss}' | b64url)"
  sig="$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -sign "$GITHUB_APP_KEY_PATH" | b64url)"
  printf '%s.%s.%s' "$h" "$p" "$sig"
}

gh_api() { # METHOD PATH TOKEN
  http "$1" "$API$2" --header "Authorization: Bearer $3" \
       --header "Accept: application/vnd.github+json" --header "X-GitHub-Api-Version: 2022-11-28"
}

preflight() {
  load_env
  require_vars GITHUB_APP_KEY_PATH
  [ -n "${GITHUB_APP_ID:-}${GITHUB_APP_CLIENT_ID:-}" ] || die "set GITHUB_APP_ID or GITHUB_APP_CLIENT_ID in $SHOKO_MARKETING_ENV"
  [ -r "$GITHUB_APP_KEY_PATH" ] || die "private key not readable: $GITHUB_APP_KEY_PATH"
}

install_token() { # JWT INSTALLATION_ID -> token
  gh_api POST "/app/installations/$2/access_tokens" "$1" | jq -r .token
}

case "$mode" in
  token)
    owner="${args[1]:-}"; [ -n "$owner" ] || die "usage: gh-app-token.sh token <owner> [--dry-run]"
    if [ "$DRY" = 1 ]; then
      echo "would: sign a 10-minute RS256 JWT (iss = app client id) with the key at GITHUB_APP_KEY_PATH"
      echo "would: GET  $API/app/installations   (Authorization: Bearer <jwt>)"
      echo "would: find the installation whose account.login is '$owner'"
      echo "would: POST $API/app/installations/<id>/access_tokens   and print .token"
      exit 0
    fi
    preflight
    jwt="$(make_jwt)"
    id="$(gh_api GET "/app/installations?per_page=100" "$jwt" | jq -r --arg o "$owner" '.[]|select(.account.login|ascii_downcase==($o|ascii_downcase))|.id' | head -1)"
    [ -n "$id" ] || die "app is not installed on '$owner' (install it at https://github.com/apps/${GITHUB_APP_SLUG:-stillshoko-bot}/installations/new)"
    install_token "$jwt" "$id"
    ;;
  whoami)
    if [ "$DRY" = 1 ]; then
      echo "would: GET $API/app, GET $API/app/installations (JWT); for each installation POST /app/installations/<id>/access_tokens (mints a 1h token, changes nothing) then GET /installation/repositories"
      exit 0
    fi
    preflight
    jwt="$(make_jwt)"
    gh_api GET /app "$jwt" | jq '{slug,id,client_id,name,owner:.owner.login,permissions,events,html_url}'
    insts="$(gh_api GET "/app/installations?per_page=100" "$jwt")"
    echo "installations: $(jq length <<<"$insts")"
    jq -c '.[]|{id,account:.account.login,type:.account.type,repository_selection,permissions,events,suspended_at}' <<<"$insts"
    for id in $(jq -r '.[].id' <<<"$insts"); do
      t="$(install_token "$jwt" "$id")"
      printf 'installation %s repositories: ' "$id"
      gh_api GET "/installation/repositories?per_page=100" "$t" | jq -c '[.repositories[].full_name]'
    done
    ;;
  *) die "usage: gh-app-token.sh {token <owner>|whoami} [--dry-run]" ;;
esac
