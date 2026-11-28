#!/usr/bin/env bash
# Post merge-gate's verdict as a GitHub review by the reviewer's app (D28). See README.md.
# Usage: review.sh PR EVENT BODY_FILE HEAD_SHA
#   EVENT: APPROVE, REQUEST_CHANGES or COMMENT
#   HEAD_SHA: the full head commit that was judged. The review is refused unless it is still the
#   PR's head, and it is pinned to that commit, so an approval never covers code nobody judged.
# Prints the review's URL. Never prints the token.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"
ag_need curl jq

[ $# -eq 4 ] || ag_die "usage: review.sh PR EVENT BODY_FILE HEAD_SHA"
pr="$1" event="$2" body_file="$3" sha="$4"
case "$pr" in ''|*[!0-9]*) ag_die "PR must be a number, got '$pr'" ;; esac
case "$event" in APPROVE|REQUEST_CHANGES|COMMENT) ;; *) ag_die "EVENT must be APPROVE, REQUEST_CHANGES or COMMENT" ;; esac
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || ag_die "HEAD_SHA must be a full 40-character commit"
[ -s "$body_file" ] || ag_die "body file is empty or missing: $body_file"

tok="$("$here/token.sh" token reviewer)"
case "$tok" in ghs_?*) ;; *) ag_die "the reviewer's token is not an installation token" ;; esac
base="$AG_API/repos/$AG_REPO_OWNER/$AG_REPO_NAME/pulls/$pr"

head="$(ag_curl GET "$base" "$tok" | jq -er .head.sha)" || ag_die "could not read PR #$pr"
[ "$head" = "$sha" ] || ag_die "PR #$pr head is $head, not the judged $sha: judge the new head"

body="$(jq -n --arg c "$sha" --arg e "$event" --rawfile b "$body_file" '{commit_id:$c, event:$e, body:$b}')"
ag_curl POST "$base/reviews" "$tok" "$body" | jq -r .html_url
