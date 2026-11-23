#!/usr/bin/env bash
# Production smoke test with the standing smoke-test account (kb/infra.md, "Production smoke
# test"): proves that a sync runs on the worker that is live now and that an agent key reads
# the result over MCP, and only that library.
#
#   scripts/smoke-prod.sh              the MCP half: list_libraries, glob, read, grep, search with
#                                      the stored agent key; another library and a bad key refused
#   scripts/smoke-prod.sh --sync       first sign in, press "Sync now" and wait for the worker's
#                                      "sync succeeded" (needs Playwright: scripts/smoke-prod-browser.mjs)
#   scripts/smoke-prod.sh --dry-run    say what would run; reads no secret, contacts nothing
#   --foreign <library id>             also ask for this library of another organization; it must
#                                      be refused like one that does not exist (nothing of it is printed)
#
# Secrets (`smoke-test-agent-key`, `smoke-test-password`) are read through gcloud into the
# process and sent on stdin; they are never printed, written to disk or put on a command line.
# Exit 0: every check passed. 3: everything else passed but "Sync now" is cooling down (free
# plan: one manual sync an hour). 1: a check failed. 2: usage or a missing tool.
set -euo pipefail

PROJECT="${SMOKE_PROJECT:-stillshoko}"
REGION="${SMOKE_REGION:-us-central1}"
MCP_URL="${SMOKE_MCP_URL:-https://mcp.stillshoko.com/mcp}"
LIBRARY="${SMOKE_LIBRARY:-testshoko/testpublic}"
QUERY="${SMOKE_QUERY:-${LIBRARY##*/}}" # the repository name: its README says it
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

SYNC=0 DRY=0 FOREIGN=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --sync) SYNC=1 ;;
    --dry-run) DRY=1 ;;
    --foreign) FOREIGN="${2:?--foreign needs a library id}"; shift ;;
    -h | --help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

tools=(gcloud curl jq)
[[ $SYNC == 1 ]] && tools+=(node)
for tool in "${tools[@]}"; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }
done

if [[ $DRY == 1 ]]; then
  echo "dry run: nothing is read from Secret Manager and nothing is contacted"
  if [[ $SYNC == 1 ]]; then
    echo "would: sign in on the web app with secret smoke-test-password, press Sync now on $LIBRARY"
    echo "would: wait for the worker's \"sync succeeded\" for that library and compare its revision with the live one"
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
