#!/usr/bin/env bash
# Bluesky tool for the Shoko Bot account.
# Usage:
#   bsky.sh whoami [--dry-run]
#   bsky.sh post <file> --validated [--dry-run]            text post, link facets, 300-grapheme limit
#   bsky.sh reply <at-uri-or-bsky.app-url> <file> --validated [--dry-run]
# --validated = you confirm post-validator returned PASS for this exact text (see README).
# Needs in the env file: BSKY_HANDLE, BSKY_APP_PASSWORD. Optional: BSKY_PDS (default https://bsky.social)
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
need curl jq

PUBLIC="https://public.api.bsky.app"
DRY=0; VALIDATED=0; args=()
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; --validated) VALIDATED=1 ;; *) args+=("$a") ;; esac; done
mode="${args[0]:-}"

TOKEN=""; DID=""; PDS=""
login() {
  load_env; require_vars BSKY_HANDLE BSKY_APP_PASSWORD
  BSKY_HANDLE="${BSKY_HANDLE#@}"   # tolerate a leading @
  PDS="${BSKY_PDS:-https://bsky.social}"
  mk_tmp
  jq -nc --arg i "$BSKY_HANDLE" --arg p "$BSKY_APP_PASSWORD" '{identifier:$i,password:$p}' > "$TMP/login.json"
  local r; r="$(http POST "$PDS/xrpc/com.atproto.server.createSession" \
      --header "Content-Type: application/json" --body-file "$TMP/login.json")" || die "Bluesky login failed (handle or app password wrong?)"
  rm -f "$TMP/login.json"
  TOKEN="$(jq -r .accessJwt <<<"$r")"; DID="$(jq -r .did <<<"$r")"
  [ -n "$TOKEN" ] && [ "$TOKEN" != null ] || die "Bluesky login returned no token"
}
auth_get() { http GET "$PDS/xrpc/$1" --header "Authorization: Bearer $TOKEN"; }

# Text file -> text on stdout; refuses empty
read_text() {
  [ -f "$1" ] || die "file not found: $1"
  local t; t="$(cat "$1")"
  [ -n "$t" ] || die "file is empty: $1"
  printf '%s' "$t"
}

# Count graphemes (Bluesky limit counts graphemes). \X needs a UTF-8 locale and grep -P.
count_graphemes() {
  local n
  if n="$(printf '%s' "$1" | LC_ALL=C.UTF-8 grep -oP '\X' 2>/dev/null | wc -l)" && [ "$n" -gt 0 ]; then
    printf '%s' "$n"
  else
    info "warning: grapheme counter unavailable, using code points (upper bound)"
    printf '%s' "$1" | jq -Rs 'length'
  fi
}

# Link facets with UTF-8 byte offsets. Trailing punctuation is not part of the URL.
facets_json() {
  jq -nc --arg t "$1" '
    def bytes: utf8bytelength;
    [ $t | match("https?://[^\\s]+"; "g")
      | { s: .offset, u: (.string | sub("[.,;:!?)\\]]+$"; "")) }
      | { index: { byteStart: ($t[0:.s] | bytes), byteEnd: (($t[0:.s] | bytes) + (.u | bytes)) },
          features: [ { "$type": "app.bsky.richtext.facet#link", uri: .u } ] } ]'
}

record_json() { # TEXT [REPLY_JSON]
  local facets; facets="$(facets_json "$1")"
  jq -nc --arg t "$1" --argjson f "$facets" --arg now "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" --argjson reply "${2:-null}" '
    { "$type":"app.bsky.feed.post", text:$t, createdAt:$now, langs:["en"] }
    + (if ($f|length)>0 then {facets:$f} else {} end)
    + (if $reply then {reply:$reply} else {} end)'
}

check_text() {
  local g b; g="$(count_graphemes "$1")"; b="$(printf '%s' "$1" | wc -c)"
  [ "$g" -le 300 ] || die "post is $g graphemes; Bluesky limit is 300 (persona.md asks for 280 or fewer)"
  [ "$b" -le 3000 ] || die "post is $b bytes; limit is 3000"
  [ "$g" -le 280 ] || info "warning: $g graphemes; persona.md asks for 280 or fewer"
  info "text ok: $g graphemes"
}

create_record() { # RECORD_JSON
  mk_tmp
  jq -nc --arg repo "$DID" --argjson rec "$1" '{repo:$repo,collection:"app.bsky.feed.post",record:$rec}' > "$TMP/post.json"
  http POST "$PDS/xrpc/com.atproto.repo.createRecord" --header "Authorization: Bearer $TOKEN" \
       --header "Content-Type: application/json" --body-file "$TMP/post.json" | jq '{uri,cid}'
}

# at-uri or https://bsky.app/profile/<handle|did>/post/<rkey> -> at-uri
to_at_uri() {
  case "$1" in
    at://*) printf '%s' "$1" ;;
    https://bsky.app/profile/*/post/*)
      local rest actor rkey did
      rest="${1#https://bsky.app/profile/}"; actor="${rest%%/*}"; rkey="${rest##*/post/}"; rkey="${rkey%%[/?#]*}"
      case "$actor" in did:*) did="$actor" ;;
        *) did="$(http GET "$PUBLIC/xrpc/com.atproto.identity.resolveHandle?handle=$actor" | jq -r .did)" ;; esac
      printf 'at://%s/app.bsky.feed.post/%s' "$did" "$rkey" ;;
    *) die "not an at:// URI or bsky.app post URL: $1" ;;
  esac
}

case "$mode" in
  whoami)
    if [ "$DRY" = 1 ]; then
      echo "would: POST \$BSKY_PDS/xrpc/com.atproto.server.createSession {identifier: <handle>, password: <app password>}"
      echo "would: GET  .../app.bsky.actor.getProfile?actor=<did>  and  com.atproto.repo.getRecord app.bsky.actor.profile/self"
      exit 0
    fi
    login
    prof="$(auth_get "app.bsky.actor.getProfile?actor=$DID")"
    rec="$(auth_get "com.atproto.repo.getRecord?repo=$DID&collection=app.bsky.actor.profile&rkey=self" 2>/dev/null || echo '{}')"
    jq -n --argjson p "$prof" --argjson r "$rec" '
      { handle:$p.handle, did:$p.did, displayName:($p.displayName // null), description:($p.description // null),
        hasAvatar:($p.avatar != null), labels:($p.labels // []),
        selfLabels:([$r.value.labels.values[]?.val]), hasBotSelfLabel:(([$r.value.labels.values[]?.val]|index("bot")) != null),
        followers:$p.followersCount, posts:$p.postsCount }'
    ;;
  post)
    file="${args[1]:-}"; [ -n "$file" ] || die "usage: bsky.sh post <file> --validated [--dry-run]"
    text="$(read_text "$file")"; check_text "$text"
    if [ "$DRY" = 1 ]; then
      echo "would: createSession, then com.atproto.repo.createRecord app.bsky.feed.post with:"
      DID="did:plc:<account>" record_json "$text" | jq .; exit 0
    fi
    [ "$VALIDATED" = 1 ] || die "refusing: pass --validated to confirm post-validator returned PASS for this text"
    login; create_record "$(record_json "$text")"
    ;;
  reply)
    target="${args[1]:-}"; file="${args[2]:-}"
    [ -n "$target" ] && [ -n "$file" ] || die "usage: bsky.sh reply <at-uri-or-url> <file> --validated [--dry-run]"
    text="$(read_text "$file")"; check_text "$text"
    uri="$(to_at_uri "$target")"
    parent="$(http GET "$PUBLIC/xrpc/app.bsky.feed.getPosts?uris=$uri" | jq -c '.posts[0] // empty')"
    [ -n "$parent" ] || die "parent post not found: $uri"
    reply="$(jq -c '{root:(.record.reply.root // {uri:.uri,cid:.cid}), parent:{uri:.uri,cid:.cid}}' <<<"$parent")"
    if [ "$DRY" = 1 ]; then
      echo "would: createSession, then createRecord app.bsky.feed.post with:"
      DID="did:plc:<account>" record_json "$text" "$reply" | jq .; exit 0
    fi
    [ "$VALIDATED" = 1 ] || die "refusing: pass --validated to confirm post-validator returned PASS for this text"
    login; create_record "$(record_json "$text" "$reply")"
    ;;
  *) die "usage: bsky.sh {whoami | post <file> | reply <uri> <file>} [--validated] [--dry-run]" ;;
esac
