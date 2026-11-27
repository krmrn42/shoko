#!/usr/bin/env bash
# dev.to (Forem) tool. Articles only: persona.md forbids bot comments on dev.to.
# Usage:
#   devto.sh whoami [--dry-run]
#   devto.sh draft <markdown-file> --validated [--dry-run]   creates an article with published:false
#   devto.sh publish <id> --validated [--dry-run]            sets published:true on that article
# Markdown file: optional front matter (title:, tags:, description:, canonical_url:) or a first "# Title" line.
# Needs in the env file: DEV_TO_API_KEY
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
need curl jq

API="https://dev.to/api"
DRY=0; VALIDATED=0; args=()
for a in "$@"; do case "$a" in --dry-run) DRY=1 ;; --validated) VALIDATED=1 ;; *) args+=("$a") ;; esac; done
mode="${args[0]:-}"

fx() { # METHOD PATH [body-file]
  local extra=(); [ -z "${3:-}" ] || extra=(--header "Content-Type: application/json" --body-file "$3")
  http "$1" "$API$2" --header "api-key: $DEV_TO_API_KEY" --header "Accept: application/vnd.forem.api-v1+json" "${extra[@]}"
}

article_json() { # FILE -> JSON with published:false
  local f="$1" body title
  [ -f "$f" ] || die "file not found: $f"
  body="$(cat "$f")"
  if [ "$(head -1 "$f")" = "---" ]; then
    # front matter: Forem reads title/tags from it; refuse anything that would publish
    sed -n '2,/^---$/p' "$f" | grep -Eiq '^published:[[:space:]]*true' && die "front matter says published: true; remove it (publish is a separate step)"
    jq -nc --arg b "$body" '{article:{body_markdown:$b,published:false}}'
  else
    title="$(grep -m1 '^# ' "$f" | sed 's/^# *//')"
    [ -n "$title" ] || die "no front matter and no '# Title' line in $f"
    body="$(sed '0,/^# /{/^# /d}' "$f")"
    jq -nc --arg t "$title" --arg b "$body" '{article:{title:$t,body_markdown:$b,published:false}}'
  fi
}

case "$mode" in
  whoami)
    if [ "$DRY" = 1 ]; then echo "would: GET $API/users/me   (header api-key: <DEV_TO_API_KEY>)"; exit 0; fi
    load_env; require_vars DEV_TO_API_KEY
    fx GET /users/me | jq '{username,name,summary,website_url,location,twitter_username,github_username,profile_image_present:(.profile_image!=null),joined_at,id}'
    ;;
  draft)
    f="${args[1]:-}"; [ -n "$f" ] || die "usage: devto.sh draft <markdown-file> --validated [--dry-run]"
    j="$(article_json "$f")"
    if [ "$DRY" = 1 ]; then echo "would: POST $API/articles with:"; jq '.article.body_markdown|=(.[0:300]+"...")' <<<"$j"; exit 0; fi
    [ "$VALIDATED" = 1 ] || die "refusing: pass --validated to confirm post-validator returned PASS for this article"
    load_env; require_vars DEV_TO_API_KEY; mk_tmp; printf '%s' "$j" > "$TMP/a.json"
    fx POST /articles "$TMP/a.json" | jq '{id,url,published,title}'
    ;;
  publish)
    id="${args[1]:-}"; [[ "$id" =~ ^[0-9]+$ ]] || die "usage: devto.sh publish <numeric-id> --validated [--dry-run]"
    if [ "$DRY" = 1 ]; then echo "would: PUT $API/articles/$id with {\"article\":{\"published\":true}}"; exit 0; fi
    [ "$VALIDATED" = 1 ] || die "refusing: pass --validated to confirm post-validator returned PASS"
    load_env; require_vars DEV_TO_API_KEY; mk_tmp; printf '{"article":{"published":true}}' > "$TMP/a.json"
    fx PUT "/articles/$id" "$TMP/a.json" | jq '{id,url,published,title}'
    ;;
  *) die "usage: devto.sh {whoami | draft <file> | publish <id>} [--validated] [--dry-run]" ;;
esac
