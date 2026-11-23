#!/usr/bin/env bash
# Production smoke test with the standing smoke-test account (kb/infra.md, "Production smoke
# test"): proves that a sync runs on the worker that is live now and that an agent key reads
# the result over MCP, and only that library.
#
#   scripts/smoke-prod.sh              the MCP half: list_libraries, glob, read, grep, search with
#                                      the stored agent key; another library and a bad key refused
#   scripts/smoke-prod.sh --sync       first sign in, press "Sync now" and wait for the worker's
#                                      "sync succeeded" (needs Playwright: scripts/smoke-prod-browser.mjs)
#   scripts/smoke-prod.sh --webhook    the GitHub webhook loop on the smoke installation only: suspend
#                                      it, GitHub's delivery answered 200 and the library is flagged,
#                                      unsuspend it, delivery 200 and the library syncs back to ready
#                                      (up to 8 minutes: the worker's tick). With the secret
#                                      smoke-test-github-pat it also adds and removes the repository
#                                      testshoko/testwebhook on the installation. Then the MCP half.
#   scripts/smoke-prod.sh --dry-run    say what would run; reads no secret, contacts nothing
#   --foreign <library id>             also ask for this library of another organization; it must
#                                      be refused like one that does not exist (nothing of it is printed)
#
# --webhook acts on GitHub as the Shoko GitHub App, and only on the installation whose account
# is `testshoko` (not configurable). It always unsuspends on the way out, also after a failure
# or Ctrl-C. It never uninstalls anything.
#
# Secrets (`smoke-test-agent-key`, `smoke-test-password`, and for --webhook
# `github-app-private-key` and optionally `smoke-test-github-pat`) are read through gcloud into
# the process and sent on stdin or a pipe; they are never printed, written to disk or put on a
# command line.
# Exit 0: every check passed. 3: everything else passed but "Sync now" is cooling down (free
# plan: one manual sync an hour). 1: a check failed. 2: usage or a missing tool.
set -euo pipefail

PROJECT="${SMOKE_PROJECT:-stillshoko}"
REGION="${SMOKE_REGION:-us-central1}"
MCP_URL="${SMOKE_MCP_URL:-https://mcp.stillshoko.com/mcp}"
LIBRARY="${SMOKE_LIBRARY:-testshoko/testpublic}"
QUERY="${SMOKE_QUERY:-${LIBRARY##*/}}" # the repository name: its README says it
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# --webhook: the only GitHub account whose installation may be suspended, and the repository
# added and removed there. Constants on purpose: no flag or variable can point this at a customer.
readonly WEBHOOK_ACCOUNT="testshoko"
readonly WEBHOOK_REPOSITORY="testshoko/testwebhook"
GITHUB_API="https://api.github.com"
GITHUB_APP_ID="${SMOKE_GITHUB_APP_ID:-5879629}"

SYNC=0 DRY=0 WEBHOOK=0 FOREIGN=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --sync) SYNC=1 ;;
    --webhook) WEBHOOK=1 ;;
    --dry-run) DRY=1 ;;
    --foreign) FOREIGN="${2:?--foreign needs a library id}"; shift ;;
    -h | --help) sed -n '2,29p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

tools=(gcloud curl jq)
[[ $SYNC == 1 ]] && tools+=(node)
[[ $WEBHOOK == 1 ]] && tools+=(openssl)
for tool in "${tools[@]}"; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }
done

if [[ $DRY == 1 ]]; then
  echo "dry run: nothing is read from Secret Manager and nothing is contacted"
  if [[ $SYNC == 1 ]]; then
    echo "would: sign in on the web app with secret smoke-test-password, press Sync now on $LIBRARY"
    echo "would: wait for the worker's \"sync succeeded\" for that library and compare its revision with the live one"
  fi
  if [[ $WEBHOOK == 1 ]]; then
    echo "would: sign a GitHub App JWT with secret github-app-private-key and find the installation on $WEBHOOK_ACCOUNT (any other account: refused)"
    echo "would: suspend it, expect GitHub's \"installation suspend\" delivery answered 200 and $LIBRARY flagged, still searchable"
    echo "would: unsuspend it (always, also on failure), expect the delivery answered 200 and $LIBRARY ready again within 8 minutes"
    echo "would: if secret smoke-test-github-pat exists, add and remove $WEBHOOK_REPOSITORY on the installation and expect both deliveries answered 200 and $LIBRARY untouched; otherwise skip"
  fi
  echo "would: read secret smoke-test-agent-key (project $PROJECT) and call $MCP_URL"
  echo "would: list_libraries (expects exactly $LIBRARY, ready), glob, read, grep, search \"$QUERY\" (hybrid, keyword, semantic)"
  echo "would: ask for a library that does not exist${FOREIGN:+ and for $FOREIGN}: refused; a wrong key: 401"
  exit 0
fi

FAILED=0 COOLDOWN=0
pass() { printf 'ok    %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*"; FAILED=1; }

# ---- Sync now, on the worker that is live -------------------------------------------
if [[ $SYNC == 1 ]]; then
  set +e
  out="$(node "$ROOT/scripts/smoke-prod-browser.mjs" sync)"
  rc=$?
  set -e
  if [[ $rc == 3 ]]; then
    COOLDOWN=1
    echo "skip  Sync now is cooling down (next from $(jq -r '.nextManualSync // "?"' <<<"$out") UTC); no sync was started"
  elif [[ $rc != 0 ]]; then
    fail "sign in and Sync now (scripts/smoke-prod-browser.mjs exit $rc)"
  else
    library_id="$(jq -r .libraryId <<<"$out")"
    clicked_at="$(jq -r .clickedAt <<<"$out")"
    pass "signed in, Sync now accepted for $LIBRARY at $clicked_at"
    live="$(gcloud run services describe worker --project "$PROJECT" --region "$REGION" \
      --format='value(status.latestReadyRevisionName)')"
    revision=""
    for _ in $(seq 1 24); do
      revision="$(gcloud logging read "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"worker\" AND jsonPayload.message=\"sync succeeded\" AND jsonPayload.libraryId=\"$library_id\" AND timestamp>=\"$clicked_at\"" \
        --project "$PROJECT" --limit 1 --format='value(resource.labels.revision_name)')"
      [[ -n $revision ]] && break
      sleep 10
    done
    if [[ -z $revision ]]; then
      fail "no \"sync succeeded\" for $library_id in the worker log within 4 minutes"
    elif [[ $revision != "$live" ]]; then
      fail "the sync ran on $revision, but the live worker revision is $live"
    else
      pass "sync succeeded on $revision, the live worker revision"
    fi
  fi
fi

# ---- MCP with the stored agent key ----------------------------------------------------
KEY="$(gcloud secrets versions access latest --secret smoke-test-agent-key --project "$PROJECT")"
[[ $KEY == shk_* ]] || { echo "secret smoke-test-agent-key does not hold an shk_ key" >&2; exit 1; }

# rpc <bearer> <json-rpc body>: prints "<http status> <result json>". The Authorization header
# travels in a curl config on stdin, so the key is in no argument list.
rpc() {
  local raw status
  raw="$(printf 'header = "Authorization: Bearer %s"\n' "$1" | curl -sS -K - -X POST "$MCP_URL" \
    -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    -H 'MCP-Protocol-Version: 2025-06-18' --data "$2" -w '\n%{http_code}')"
  status="${raw##*$'\n'}"
  raw="${raw%$'\n'*}"
  # Streamable HTTP may answer as JSON or as one SSE event.
  if grep -q '^data: ' <<<"$raw"; then raw="$(sed -n 's/^data: //p' <<<"$raw" | tail -1)"; fi
  printf '%s %s\n' "$status" "$(jq -c '.result // {error: .error}' <<<"$raw" 2>/dev/null || echo '{}')"
}
# call <tool> <arguments json>: sets STATUS, IS_ERROR and TEXT.
call() {
  local body answer
  body="$(jq -nc --arg name "$1" --argjson args "$2" \
    '{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:$name,arguments:$args}}')"
  answer="$(rpc "$KEY" "$body")"
  STATUS="${answer%% *}"
  RESULT="${answer#* }"
  IS_ERROR="$(jq -r '.isError // (has("error"))' <<<"$RESULT")"
  TEXT="$(jq -r '[.content[]? | select(.type=="text") | .text] | join("\n")' <<<"$RESULT")"
}
lib_arg() { jq -nc --arg library "$1" "$2"; }

# ---- GitHub webhook loop on the smoke installation ------------------------------------
# gh_app <method> <path>: a GitHub API call as the app (a fresh JWT each time; the private key
# goes from Secret Manager to openssl through a pipe). Prints "<http status>\n<body>".
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
gh_app() {
  local now head claims sig
  now="$(date +%s)"
  head="$(printf '{"alg":"RS256","typ":"JWT"}' | b64url)"
  claims="$(printf '{"iat":%d,"exp":%d,"iss":"%s"}' $((now - 60)) $((now + 300)) "$GITHUB_APP_ID" | b64url)"
  sig="$(printf '%s.%s' "$head" "$claims" | openssl dgst -sha256 -sign \
    <(gcloud secrets versions access latest --secret github-app-private-key --project "$PROJECT") | b64url)"
  printf 'header = "Authorization: Bearer %s.%s.%s"\n' "$head" "$claims" "$sig" | curl -sS -K - -X "$1" \
    -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' \
    "$GITHUB_API$2" -w '\n%{http_code}' | awk '{ lines[NR] = $0 } END { print lines[NR]; for (i = 1; i < NR; i++) print lines[i] }'
}
gh_status() { head -1 <<<"$1"; }
gh_body() { tail -n +2 <<<"$1"; }
# gh_pat <method> <path>: the same with the person's token from smoke-test-github-pat.
gh_pat() {
  printf 'header = "Authorization: Bearer %s"\n' "$PAT" | curl -sS -K - -X "$1" -o /dev/null \
    -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' \
    "$GITHUB_API$2" -w '%{http_code}'
}
# delivery <event> <action> <since, ISO>: waits up to 90 s for GitHub's delivery of that event
# to the app's webhook after <since>; prints the HTTP status Shoko answered, or nothing.
delivery() {
  local answer code
  for _ in $(seq 1 18); do
    answer="$(gh_app GET '/app/hook/deliveries?per_page=30')"
    code="$(gh_body "$answer" | jq -r --arg e "$1" --arg a "$2" --arg t "$3" \
      '[.[]? | select(.event==$e and .action==$a and .delivered_at >= $t and (.redelivery|not))] | first | .status_code // empty' 2>/dev/null)"
    [[ -n $code ]] && { echo "$code"; return 0; }
    sleep 5
  done
}
library_status() {
  call list_libraries '{}'
  jq -r --arg n "$LIBRARY" '(.structuredContent.libraries // [])[] | select(.name==$n) | .status' <<<"$RESULT"
}
# GitHub's `delivered_at` has milliseconds; a prefix without them compares correctly as text.
# Two seconds back covers a small clock difference.
stamp() { date -u -d '2 seconds ago' +%Y-%m-%dT%H:%M:%S; }
SUSPENDED_ID="" ADDED_REPOSITORY="" PAT=""
webhook_cleanup() {
  if [[ -n $ADDED_REPOSITORY ]]; then
    gh_pat DELETE "/user/installations/$INSTALLATION_ID/repositories/$ADDED_REPOSITORY" >/dev/null || true
    ADDED_REPOSITORY=""
  fi
  if [[ -n $SUSPENDED_ID ]]; then
    local id="$SUSPENDED_ID" left
    gh_app DELETE "/app/installations/$id/suspended" >/dev/null || true
    left="$(gh_body "$(gh_app GET "/app/installations/$id")" | jq -r '.suspended_at // "null"')"
    if [[ $left == null ]]; then
      SUSPENDED_ID=""
    else
      echo "FAIL  the $WEBHOOK_ACCOUNT installation $id is STILL SUSPENDED: run  DELETE /app/installations/$id/suspended  with an App JWT now" >&2
    fi
  fi
  PAT=""
}

if [[ $WEBHOOK == 1 ]]; then
  trap webhook_cleanup EXIT
  trap 'exit 130' INT TERM
  installation="$(gh_body "$(gh_app GET '/app/installations?per_page=100')" |
    jq -c --arg a "$WEBHOOK_ACCOUNT" '[.[]? | select(.account.login==$a)] | first // empty')"
  INSTALLATION_ID="$(jq -r '.id // empty' <<<"$installation")"
  # Read it back by id and compare the account again: nothing below runs for any other account.
  confirmed="$(gh_body "$(gh_app GET "/app/installations/${INSTALLATION_ID:-0}")" | jq -r '.account.login // empty')"
  if [[ -z $INSTALLATION_ID || $confirmed != "$WEBHOOK_ACCOUNT" ]]; then
    fail "webhook: no installation of the app on $WEBHOOK_ACCOUNT (refusing to touch any other)"
  elif [[ $(jq -r '.suspended_at // "null"' <<<"$installation") != null ]]; then
    SUSPENDED_ID="$INSTALLATION_ID" # a run that died before: the exit trap unsuspends it
    fail "webhook: the $WEBHOOK_ACCOUNT installation was already suspended; unsuspending it now, run again after the library is ready"
  elif [[ $(library_status) != ready ]]; then
    fail "webhook: $LIBRARY is not ready before the test; nothing was suspended"
  else
    id="$INSTALLATION_ID"
    since="$(stamp)"
    SUSPENDED_ID="$id"
    code="$(gh_status "$(gh_app PUT "/app/installations/$id/suspended")")"
    if [[ $code != 204 ]]; then
      fail "webhook: suspending the $WEBHOOK_ACCOUNT installation answered HTTP $code"
    else
      answered="$(delivery installation suspend "$since")"
      if [[ $answered == 200 ]]; then pass "webhook: installation suspend delivered, Shoko answered 200"; else fail "webhook: installation suspend delivery: Shoko answered ${answered:-nothing within 90 s}"; fi
      status="$(library_status)"
      if [[ $status == error ]]; then pass "webhook: $LIBRARY is flagged while suspended (status error)"; else fail "webhook: $LIBRARY is \"$status\" while suspended, expected error"; fi
      call search "$(jq -nc --arg library "$LIBRARY" --arg query "$QUERY" '{query:$query,library:$library,mode:"keyword"}')"
      if [[ $IS_ERROR == false ]] && grep -q "^[0-9]*\. $LIBRARY:" <<<"$TEXT"; then
        pass "webhook: what was indexed is still searchable while suspended"
      else
        fail "webhook: search in $LIBRARY found nothing while suspended"
      fi
    fi
    since="$(stamp)"
    code="$(gh_status "$(gh_app DELETE "/app/installations/$id/suspended")")"
    if [[ $code == 204 ]]; then
      SUSPENDED_ID=""
      answered="$(delivery installation unsuspend "$since")"
      if [[ $answered == 200 ]]; then pass "webhook: installation unsuspend delivered, Shoko answered 200"; else fail "webhook: installation unsuspend delivery: Shoko answered ${answered:-nothing within 90 s}"; fi
      status=""
      for _ in $(seq 1 32); do
        status="$(library_status)"
        [[ $status == ready ]] && break
        sleep 15
      done
      if [[ $status == ready ]]; then pass "webhook: $LIBRARY synced back to ready after the unsuspend"; else fail "webhook: $LIBRARY is still \"$status\" 8 minutes after the unsuspend"; fi
    else
      fail "webhook: unsuspending answered HTTP $code (the exit trap tries again)"
    fi

    # Repository added and removed: needs a person's token (GitHub refuses the app and gh here).
    if PAT="$(gcloud secrets versions access latest --secret smoke-test-github-pat --project "$PROJECT" 2>/dev/null)" && [[ -n $PAT ]]; then
      repository="$(curl -sS "$GITHUB_API/repos/$WEBHOOK_REPOSITORY" | jq -r 'select(.owner.login=="'"$WEBHOOK_ACCOUNT"'") | .id // empty')"
      if [[ -z $repository ]]; then
        fail "webhook: $WEBHOOK_REPOSITORY not found on GitHub"
      else
        since="$(stamp)"
        code="$(gh_pat PUT "/user/installations/$id/repositories/$repository")"
        [[ $code == 204 ]] && ADDED_REPOSITORY="$repository"
        answered="$(delivery installation_repositories added "$since")"
        if [[ $code == 204 && $answered == 200 ]]; then pass "webhook: $WEBHOOK_REPOSITORY added, delivery answered 200"; else fail "webhook: adding $WEBHOOK_REPOSITORY: GitHub HTTP $code, delivery ${answered:-none}"; fi
        since="$(stamp)"
        code="$(gh_pat DELETE "/user/installations/$id/repositories/$repository")"
        [[ $code == 204 ]] && ADDED_REPOSITORY=""
        answered="$(delivery installation_repositories removed "$since")"
        if [[ $code == 204 && $answered == 200 ]]; then pass "webhook: $WEBHOOK_REPOSITORY removed, delivery answered 200"; else fail "webhook: removing $WEBHOOK_REPOSITORY: GitHub HTTP $code, delivery ${answered:-none}"; fi
        # A repository that is no library must flag none: the MCP half below requires
        # $LIBRARY to be the only library and ready.
      fi
    else
      echo "skip  repository added and removed: secret smoke-test-github-pat does not exist (a person's token; kb/infra.md)"
    fi
    PAT=""
  fi
fi

call list_libraries '{}'
names="$(jq -r '(.structuredContent.libraries // []) | map(.name) | join(",")' <<<"$RESULT")"
state="$(jq -r --arg n "$LIBRARY" '(.structuredContent.libraries // [])[] | select(.name==$n) | "\(.status), \(.documents) documents, \(.stored_bytes) bytes, last synced \(.last_synced_at)"' <<<"$RESULT")"
if [[ $STATUS == 200 && $names == "$LIBRARY" && $state == ready,* ]]; then
  pass "list_libraries: exactly $LIBRARY ($state)"
else
  fail "list_libraries: HTTP $STATUS, libraries [$names], $LIBRARY is: ${state:-absent}"
fi

call glob "$(lib_arg "$LIBRARY" '{pattern:"**",library:$library}')"
path="$(sed -n "s|^$LIBRARY:\(.*\) ([0-9]* lines\{0,1\})\$|\1|p" <<<"$TEXT" | head -1)"
if [[ $IS_ERROR == false && -n $path ]]; then
  pass "glob **: $(grep -c "^$LIBRARY:" <<<"$TEXT") path(s), first $path"
else
  fail "glob **: HTTP $STATUS, no path of $LIBRARY in the answer"
fi

if [[ -n $path ]]; then
  call read "$(jq -nc --arg library "$LIBRARY" --arg path "$path" '{library:$library,path:$path}')"
  if [[ $IS_ERROR == false && -n ${TEXT//[[:space:]]/} ]]; then
    pass "read $path: $(grep -c $'^[0-9]*\t' <<<"$TEXT") line(s), first \"$(sed -n $'s/^1\t//p' <<<"$TEXT" | cut -c1-60)\""
  else
    fail "read $path: HTTP $STATUS, error or empty"
  fi
fi

call grep "$(lib_arg "$LIBRARY" '{pattern:"\\S",library:$library}')"
if [[ $IS_ERROR == false ]] && grep -q "^$LIBRARY:.*:[0-9]*:" <<<"$TEXT"; then
  pass "grep \\S: $(grep -c "^$LIBRARY:" <<<"$TEXT") matching line(s)"
else
  fail "grep \\S: HTTP $STATUS, no matching line of $LIBRARY"
fi

# keyword proves the index, semantic proves the query embedding, hybrid is what agents get.
for mode in hybrid keyword semantic; do
  call search "$(jq -nc --arg library "$LIBRARY" --arg query "$QUERY" --arg mode "$mode" \
    '{query:$query,library:$library,mode:$mode}')"
  if [[ $IS_ERROR == false ]] && grep -q "^[0-9]*\. $LIBRARY:" <<<"$TEXT"; then
    pass "search \"$QUERY\" ($mode): $(grep -c "^[0-9]*\. $LIBRARY:" <<<"$TEXT") hit(s)"
  else
    fail "search \"$QUERY\" ($mode): HTTP $STATUS, no hit in $LIBRARY (set SMOKE_QUERY to words the repository contains)"
  fi
done

# Another library must be refused, and exactly like one that does not exist.
missing="00000000-0000-4000-8000-$(date +%s%N | cut -c1-12)"
call read "$(jq -nc --arg library "$missing" --arg path "${path:-README.md}" '{library:$library,path:$path}')"
refusal="$TEXT"
if [[ $IS_ERROR == true && -n $refusal ]]; then
  pass "read from a library that does not exist: refused (\"$refusal\")"
else
  fail "read from a library that does not exist was not refused"
fi
if [[ -n $FOREIGN ]]; then
  call read "$(jq -nc --arg library "$FOREIGN" --arg path "${path:-README.md}" '{library:$library,path:$path}')"
  if [[ $IS_ERROR == true && $TEXT == "$refusal" ]]; then
    pass "read from the other organization's library: refused with the same answer"
  else
    fail "read from the other organization's library was NOT refused like a missing one (answer withheld)"
  fi
  for tool in glob grep; do
    call "$tool" "$(lib_arg "$FOREIGN" '{pattern:".",library:$library}')"
    foreign_answer="$TEXT"
    call "$tool" "$(lib_arg "$missing" '{pattern:".",library:$library}')"
    if [[ $foreign_answer == "$TEXT" ]]; then
      pass "$tool in the other organization's library: the same answer as for a missing one"
    else
      fail "$tool in the other organization's library answered differently from a missing one (answer withheld)"
    fi
  done
fi

bad="$(rpc "shk_smoke_invalid_key" '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_libraries","arguments":{}}}')"
if [[ ${bad%% *} == 401 ]]; then pass "a wrong key: 401"; else fail "a wrong key answered HTTP ${bad%% *}"; fi

unset KEY
if [[ $FAILED == 1 ]]; then echo "smoke test FAILED"; exit 1; fi
if [[ $COOLDOWN == 1 ]]; then echo "MCP checks passed; NOT COMPLETE: no sync was run (cooldown)"; exit 3; fi
echo "smoke test passed"
