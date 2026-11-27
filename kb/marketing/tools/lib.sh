# shellcheck shell=bash
# Shared helpers for the marketing tools. Sourced, not run.
# Rules: never print a secret; never put a secret on a command line (it shows in `ps`);
# secrets go to curl through a private temp file (--config / --data-binary @file).

TOOLS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_ENV="/home/data/repos/github.com/krmrn42/shoko/.env.marketing"
SHOKO_MARKETING_ENV="${SHOKO_MARKETING_ENV:-$DEFAULT_ENV}"

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
info() { printf '%s\n' "$*" >&2; }

need() { for c in "$@"; do command -v "$c" >/dev/null 2>&1 || die "required command not found: $c"; done; }

load_env() {
  [ -f "$SHOKO_MARKETING_ENV" ] || die "env file not found: $SHOKO_MARKETING_ENV (set SHOKO_MARKETING_ENV)"
  local mode; mode="$(stat -c %a "$SHOKO_MARKETING_ENV" 2>/dev/null || echo '?')"
  case "$mode" in 600|400) ;; *) die "env file mode is $mode, must be 600: chmod 600 $SHOKO_MARKETING_ENV" ;; esac
  set -a
  # shellcheck disable=SC1090
  . "$SHOKO_MARKETING_ENV"
  set +a
}

# require_vars NAME... : fails naming the missing variables, never printing values
require_vars() {
  local v missing=""
  for v in "$@"; do [ -n "${!v:-}" ] || missing="$missing $v"; done
  [ -z "$missing" ] || die "missing in $SHOKO_MARKETING_ENV:$missing"
}

# Private temp dir, removed on exit.
TMP=""
mk_tmp() {
  [ -n "$TMP" ] && return 0
  local old; old="$(umask)"; umask 077
  TMP="$(mktemp -d)"; umask "$old"
  trap 'rm -rf "$TMP"' EXIT
}

# http METHOD URL [--header "Name: value"]... [--body-file FILE]
# Prints the response body on stdout; fails on HTTP >= 400 with the status and the
# (secret-free) response body. Headers are passed through a private config file.
http() {
  local method="$1" url="$2"; shift 2
  mk_tmp
  local cfg="$TMP/curl.cfg" out="$TMP/resp.$RANDOM" body="" code
  : > "$cfg"
  {
    printf 'url = "%s"\n' "$url"
    printf 'request = "%s"\n' "$method"
    printf 'silent\nshow-error\nmax-time = 30\n'
    printf 'header = "User-Agent: shoko-marketing-tools"\n'
  } >> "$cfg"
  while [ $# -gt 0 ]; do
    case "$1" in
      --header) printf 'header = "%s"\n' "$2" >> "$cfg"; shift 2 ;;
      --body-file) body="$2"; shift 2 ;;
      *) die "http: bad arg $1" ;;
    esac
  done
  [ -z "$body" ] || printf 'data-binary = "@%s"\n' "$body" >> "$cfg"
  code="$(curl --config "$cfg" -o "$out" -w '%{http_code}' || true)"
  case "$code" in
    2??) cat "$out" ;;
    *) printf 'error: HTTP %s from %s %s\n' "$code" "$method" "${url%%\?*}" >&2
       head -c 600 "$out" >&2; printf '\n' >&2; return 1 ;;
  esac
}
