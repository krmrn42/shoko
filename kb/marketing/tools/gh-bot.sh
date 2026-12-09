#!/usr/bin/env bash
# GitHub tool for the persona account `stillshokobot`, acting on OTHER projects' public repositories.
# Uses the classic token BOT_GITHUB_PAT (scope public_repo only). Our own repos (krmrn42, stillshoko)
# are refused: they use the app token (gh-app-token.sh).
# Usage:
#   gh-bot.sh whoami [--dry-run]
#   gh-bot.sh star <owner/repo> --validated [--dry-run]
#   gh-bot.sh fork <owner/repo> --validated [--dry-run]
#   gh-bot.sh put-file <owner/fork-repo> <branch> <path> <local-file> <commit-message-file> --validated [--dry-run]
#   gh-bot.sh open-pr <upstream owner/repo> <stillshokobot:branch> <title-file> <body-file> --validated [--dry-run]
#   gh-bot.sh comment <owner/repo> <issue-or-pr-number> <body-file> --validated [--dry-run]
# Needs in the env file: BOT_GITHUB_PAT
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
need curl jq base64

API="https://api.github.com"
BOT="stillshokobot"
DRY=0; VALIDATED=0; args=()
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; --validated) VALIDATED=1 ;; *) args+=("$a") ;; esac; done
mode="${args[0]:-}"

HDRS=(--header "Accept: application/vnd.github+json" --header "X-GitHub-Api-Version: 2022-11-28")

lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

# repo_arg VALUE : validates owner/repo; refuses our own owners (they use the app token)
repo_arg() {
  [[ "$1" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "not an owner/repo: $1"
  case "$(lower "${1%%/*}")" in
    krmrn42|stillshoko) die "refusing: ${1%%/*} is our own; the persona acts on others' repositories only (use gh-app-token.sh)" ;;
  esac
}
safe_path() { [[ "$2" =~ ^[A-Za-z0-9._/-]+$ ]] && [[ "$2" != /* ]] && [[ "$2" != *..* ]] || die "bad $1: $2"; }
file_arg() { [ -f "$2" ] || die "$1 not found: $2"; }
need_validated() { [ "$VALIDATED" = 1 ] || [ "$DRY" = 1 ] || die "refusing: pass --validated to confirm post-validator returned PASS for this exact text"; }

would() { # METHOD PATH [json]
  echo "would: $1 $API$2   (header Authorization: Bearer <BOT_GITHUB_PAT>, not read)"
  [ -z "${3:-}" ] || { echo "body:"; printf '%s\n' "$3" | jq .; }
}

fx() { # METHOD PATH [body-file]
  local extra=(); [ -z "${3:-}" ] || extra=(--header "Content-Type: application/json" --body-file "$3")
  [ -n "${3:-}" ] || [ "$1" = GET ] || extra=(--header "Content-Length: 0")
  http "$1" "$API$2" --header "Authorization: Bearer $BOT_GITHUB_PAT" "${HDRS[@]}" "${extra[@]}"
}

# probe METHOD PATH : prints HTTP status; body to $TMP/probe.json; never fails on 4xx
probe() {
  mk_tmp
  local cfg="$TMP/probe.cfg"
  { printf 'url = "%s%s"\nrequest = "%s"\nsilent\nshow-error\nmax-time = 30\n' "$API" "$2" "$1"
    printf 'header = "User-Agent: shoko-marketing-tools"\nheader = "Authorization: Bearer %s"\n' "$BOT_GITHUB_PAT"
    printf 'header = "Accept: application/vnd.github+json"\nheader = "X-GitHub-Api-Version: 2022-11-28"\n'
    printf 'output = "%s/probe.json"\nwrite-out = "%%{http_code}"\n' "$TMP"; } > "$cfg"
  curl --config "$cfg" || true
}

# whoami_raw : GET /user with response headers; sets LOGIN, SCOPES; body in $TMP/user.json
# Doc: https://docs.github.com/en/rest/users/users#get-the-authenticated-user (header X-OAuth-Scopes: classic tokens)
whoami_raw() {
  mk_tmp
  local cfg="$TMP/who.cfg" code
  { printf 'url = "%s/user"\nsilent\nshow-error\nmax-time = 30\n' "$API"
    printf 'header = "User-Agent: shoko-marketing-tools"\nheader = "Authorization: Bearer %s"\n' "$BOT_GITHUB_PAT"
    printf 'header = "Accept: application/vnd.github+json"\nheader = "X-GitHub-Api-Version: 2022-11-28"\n'
    printf 'output = "%s/user.json"\ndump-header = "%s/user.hdr"\nwrite-out = "%%{http_code}"\n' "$TMP" "$TMP"; } > "$cfg"
  code="$(curl --config "$cfg" || true)"
  [ "$code" = 200 ] || die "GET /user answered HTTP $code (token invalid or expired?)"
  LOGIN="$(jq -r .login "$TMP/user.json")"
  SCOPES="$(grep -i '^x-oauth-scopes:' "$TMP/user.hdr" | head -1 | cut -d: -f2- | tr -d ' \r\n' || true)"
}

# guard : every real write starts here
guard() {
  load_env; require_vars BOT_GITHUB_PAT
  whoami_raw
  [ "$LOGIN" = "$BOT" ] || die "token belongs to '$LOGIN', not $BOT; refusing to write"
  [ "$SCOPES" = "public_repo" ] || die "token scopes are '$SCOPES', must be exactly 'public_repo'; refusing to write"
}

case "$mode" in
  whoami)
    if [ "$DRY" = 1 ]; then would GET /user; exit 0; fi
    load_env; require_vars BOT_GITHUB_PAT; whoami_raw
    jq --arg scopes "$SCOPES" '{login,name,bio,html_url,scopes:$scopes}' "$TMP/user.json"
    [ "$LOGIN" = "$BOT" ] || info "warning: login is not $BOT; writes will be refused"
    [ "$SCOPES" = "public_repo" ] || info "warning: scopes are not exactly public_repo; writes will be refused"
    ;;

  star)
    r="${args[1]:-}"; [ -n "$r" ] || die "usage: gh-bot.sh star <owner/repo> --validated [--dry-run]"
    repo_arg "$r"
    # https://docs.github.com/en/rest/activity/starring#star-a-repository-for-the-authenticated-user (204)
    if [ "$DRY" = 1 ]; then would PUT "/user/starred/$r"; exit 0; fi
    need_validated; guard
    fx PUT "/user/starred/$r" >/dev/null && echo "starred $r as $BOT"
    ;;

  fork)
    r="${args[1]:-}"; [ -n "$r" ] || die "usage: gh-bot.sh fork <owner/repo> --validated [--dry-run]"
    repo_arg "$r"
    # https://docs.github.com/en/rest/repos/forks#create-a-fork (202; asynchronous)
    if [ "$DRY" = 1 ]; then would POST "/repos/$r/forks" '{}'; echo "then: poll GET $API/repos/$BOT/${r#*/} until 200 (up to 2 minutes)"; exit 0; fi
    need_validated; guard
    mk_tmp; printf '{}' > "$TMP/fork.json"
    fx POST "/repos/$r/forks" "$TMP/fork.json" | jq '{full_name,html_url,fork,parent:.parent.full_name}'
    # https://docs.github.com/en/rest/repos/repos#get-a-repository
    for _ in $(seq 1 24); do
      [ "$(probe GET "/repos/$BOT/${r#*/}")" = 200 ] && { echo "fork ready: $BOT/${r#*/}"; exit 0; }
      sleep 5
    done
    die "fork $BOT/${r#*/} not answering after 2 minutes; check later"
    ;;

  put-file)
    r="${args[1]:-}"; br="${args[2]:-}"; p="${args[3]:-}"; f="${args[4]:-}"; m="${args[5]:-}"
    [ -n "$m" ] || die "usage: gh-bot.sh put-file <owner/fork-repo> <branch> <path> <local-file> <commit-message-file> --validated [--dry-run]"
    repo_arg "$r"; [ "$(lower "${r%%/*}")" = "$BOT" ] || die "put-file writes only to $BOT's own forks, not $r"
    safe_path branch "$br"; safe_path path "$p"; file_arg "local file" "$f"; file_arg "commit message file" "$m"
    msg="$(cat "$m")"; [ -n "$msg" ] || die "commit message file is empty"
    content="$(base64 -w0 < "$f")"
    if [ "$DRY" = 1 ]; then
      echo "would: GET $API/repos/$r (default branch), GET .../git/ref/heads/$br"
      echo "if the branch is missing: POST $API/repos/$r/git/refs {ref: refs/heads/$br, sha: <default branch head>}"
      echo "  docs: https://docs.github.com/en/rest/git/refs#create-a-reference"
      echo "then GET $API/repos/$r/contents/$p?ref=$br (blob sha if the file exists)"
      would PUT "/repos/$r/contents/$p" "$(jq -nc --arg m "$msg" --arg c "$content" --arg b "$br" '{message:$m,content:($c[0:60]+"..."),branch:$b,sha:"<current blob sha if the file exists>"}')"
      exit 0
    fi
    need_validated; guard; mk_tmp
    # https://docs.github.com/en/rest/repos/repos#get-a-repository
    def="$(fx GET "/repos/$r" | jq -r .default_branch)"
    [ "$br" != "$def" ] || die "refusing to write to the fork's default branch ($def); use a topic branch"
    # https://docs.github.com/en/rest/git/refs#get-a-reference
    if [ "$(probe GET "/repos/$r/git/ref/heads/$br")" != 200 ]; then
      base="$(fx GET "/repos/$r/git/ref/heads/$def" | jq -r .object.sha)"
      jq -nc --arg r "refs/heads/$br" --arg s "$base" '{ref:$r,sha:$s}' > "$TMP/ref.json"
      # https://docs.github.com/en/rest/git/refs#create-a-reference
      fx POST "/repos/$r/git/refs" "$TMP/ref.json" >/dev/null; info "created branch $br from $def"
    fi
    # https://docs.github.com/en/rest/repos/contents#get-repository-content
    sha=""
    code="$(probe GET "/repos/$r/contents/$p?ref=$br")"
    case "$code" in
      200) sha="$(jq -r '.sha' "$TMP/probe.json")" ;;
      404) ;;
      *) die "GET contents answered HTTP $code" ;;
    esac
    jq -nc --arg m "$msg" --arg c "$content" --arg b "$br" --arg s "$sha" \
      '{message:$m,content:$c,branch:$b} + (if $s=="" then {} else {sha:$s} end)' > "$TMP/put.json"
    # https://docs.github.com/en/rest/repos/contents#create-or-update-file-contents
    fx PUT "/repos/$r/contents/$p" "$TMP/put.json" | jq '{path:.content.path,commit:.commit.sha,url:.commit.html_url}'
    ;;

  open-pr)
    r="${args[1]:-}"; head="${args[2]:-}"; tf="${args[3]:-}"; bf="${args[4]:-}"
    [ -n "$bf" ] || die "usage: gh-bot.sh open-pr <upstream owner/repo> <$BOT:branch> <title-file> <body-file> --validated [--dry-run]"
    repo_arg "$r"
    [[ "$head" == "$BOT:"* ]] || die "head must be $BOT:<branch>, got $head"
    safe_path head-branch "${head#*:}"; file_arg "title file" "$tf"; file_arg "body file" "$bf"
    title="$(head -1 "$tf")"; [ -n "$title" ] || die "title file is empty"
    j="$(jq -nc --arg t "$title" --arg h "$head" --rawfile b "$bf" '{title:$t,head:$h,body:$b}')"
    # https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request
    if [ "$DRY" = 1 ]; then would POST "/repos/$r/pulls" "$j"; exit 0; fi
    need_validated; guard; mk_tmp; printf '%s' "$j" > "$TMP/pr.json"
    fx POST "/repos/$r/pulls" "$TMP/pr.json" | jq '{number,html_url,state,title}'
    ;;

  comment)
    r="${args[1]:-}"; n="${args[2]:-}"; bf="${args[3]:-}"
    [ -n "$bf" ] || die "usage: gh-bot.sh comment <owner/repo> <issue-number> <body-file> --validated [--dry-run]"
    repo_arg "$r"; [[ "$n" =~ ^[0-9]+$ ]] || die "issue number must be numeric: $n"; file_arg "body file" "$bf"
    j="$(jq -nc --rawfile b "$bf" '{body:$b}')"
    # https://docs.github.com/en/rest/issues/comments#create-an-issue-comment (issues and pull requests)
    if [ "$DRY" = 1 ]; then would POST "/repos/$r/issues/$n/comments" "$j"; exit 0; fi
    need_validated; guard; mk_tmp; printf '%s' "$j" > "$TMP/c.json"
    fx POST "/repos/$r/issues/$n/comments" "$TMP/c.json" | jq '{id,html_url}'
    ;;

  *) die "usage: gh-bot.sh {whoami | star <repo> | fork <repo> | put-file <fork> <branch> <path> <file> <msg-file> | open-pr <repo> <head> <title-file> <body-file> | comment <repo> <n> <body-file>} [--validated] [--dry-run]" ;;
esac
