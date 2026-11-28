#!/usr/bin/env bash
# git credential helper: answers `get` for https://github.com with the agent's app token.
# Configured by env.sh as: credential.https://github.com.helper = "!<this> ROLE"
# git appends the operation (get, store, erase); store and erase are ignored.
set -euo pipefail
role="${1:-}"; op="${2:-}"
[ "$op" = get ] || exit 0
host="" protocol=""
while IFS='=' read -r k v; do
  [ -n "$k" ] || break
  case "$k" in host) host="$v" ;; protocol) protocol="$v" ;; esac
done
[ "$protocol" = https ] && [ "$host" = github.com ] || exit 0
tok="$("$(dirname "${BASH_SOURCE[0]}")/token.sh" token "$role")"
printf 'username=x-access-token\npassword=%s\n' "$tok"
