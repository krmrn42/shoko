#!/usr/bin/env bash
# Digest of Claude Code session transcripts, for the `retro` agent: a readable timeline of what
# the owner said, what the session answered, which tools and agents it used, what failed and
# what it cost. The transcripts are megabytes of JSON lines; this prints kilobytes of text.
#
#   session-digest.sh list [--dir <project dir>]
#       one line per session: id, first and last timestamp, turns, subagents
#   session-digest.sh show <session id> [--since <ISO timestamp>] [--dir <project dir>]
#       the timeline of one session, optionally only what happened after a timestamp
#
# Default project dir: the lead's worktree,
#   ~/.claude/projects/-home-data-repos-github-com-krmrn42-shoko--claude-worktrees-lead
# Reads only. Long texts are cut (owner 700, session 400, tool input 200, error 300 characters).
# The transcript format belongs to Claude Code and may change: a session that yields no
# record is an error, never an empty digest.
set -euo pipefail

DIR="$HOME/.claude/projects/-home-data-repos-github-com-krmrn42-shoko--claude-worktrees-lead"
cmd="${1:-}"; [ $# -gt 0 ] && shift
id=""; since=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --since) since="$2"; shift 2 ;;
    -*) echo "error: unknown option $1" >&2; exit 2 ;;
    *) id="$1"; shift ;;
  esac
done
command -v jq >/dev/null || { echo "error: jq not found" >&2; exit 2; }
[ -d "$DIR" ] || { echo "error: no such project dir: $DIR" >&2; exit 1; }

case "$cmd" in
list)
  found=0
  for f in "$DIR"/*.jsonl; do
    [ -e "$f" ] || continue
    found=1
    sid="$(basename "$f" .jsonl)"
    subs=0
    if [ -d "$DIR/$sid/subagents" ]; then subs="$(find "$DIR/$sid/subagents" -name '*.meta.json' | wc -l)"; fi
    jq -rs --arg sid "$sid" --arg subs "$subs" '
      [.[] | select(.timestamp != null)] as $t
      | "\($sid)  \($t[0].timestamp // "?") .. \($t[-1].timestamp // "?")  turns=\([.[] | select(.type=="system" and .subtype=="turn_duration")] | length)  subagents=\($subs)"' "$f"
  done
  [ "$found" = 1 ] || { echo "error: no session in $DIR" >&2; exit 1; }
  ;;
show)
  [ -n "$id" ] || { echo "usage: session-digest.sh show <session id> [--since <ISO>]" >&2; exit 2; }
  f="$DIR/$id.jsonl"
  [ -f "$f" ] || { echo "error: no such session: $f" >&2; exit 1; }
  out="$(jq -r --arg since "$since" '
    def cut($n): tostring | gsub("\\s+"; " ") | if length > $n then .[0:$n] + " […]" else . end;
    select(.timestamp != null and ($since == "" or .timestamp > $since))
    | select(.isSidechain != true)
    | .timestamp[0:19] as $ts
    | if .type == "user" and (.message.content | type) == "string" and (.isMeta != true) then
        "\($ts) OWNER   \(.message.content | cut(700))"
      elif .type == "user" and (.message.content | type) == "array" then
        .message.content[]
        | select(.type == "tool_result" and .is_error == true)
        | "\($ts) ERROR   \(.content | cut(300))"
      elif .type == "assistant" then
        .message.content[]?
        | if .type == "text" then "\($ts) SESSION \(.text | cut(400))"
          elif .type == "tool_use" and .name == "Agent" then
            "\($ts) AGENT   \(.input.subagent_type // "general-purpose") [\(.input.model // "default")] \(.input.description // "") :: \(.input.prompt | cut(200))"
          elif .type == "tool_use" then
            "\($ts) TOOL    \(.name) \((.input.description // .input.command // .input.file_path // .input.query // (.input | tostring)) | cut(200))"
          else empty end
      elif .type == "system" and .subtype == "turn_duration" then
        "\($ts) TURN    \((.durationMs / 1000) | floor) s, \(.messageCount // "?") messages"
      elif .type == "system" and .subtype == "compact_boundary" then
        "\($ts) COMPACT context was summarised here"
      else empty end' "$f")"
  [ -n "$out" ] || { echo "error: no record read from $f (since='$since'): nothing after that time, or the format changed" >&2; exit 1; }
  printf '%s\n' "$out"
  echo
  echo "== totals (whole session)"
  jq -rs '
    [.[] | select(.type=="assistant") | {r: .requestId, u: .message.usage}] | unique_by(.r) as $u
    | "requests=\($u | length)  output_tokens=\([$u[].u.output_tokens // 0] | add)  cache_read_tokens=\([$u[].u.cache_read_input_tokens // 0] | add)",
      "tool calls: " + ([.[] | select(.type=="assistant") | .message.content[]? | select(.type=="tool_use") | .name] | group_by(.) | map("\(.[0])=\(length)") | join(" ")),
      "tool errors=\([.[] | select(.type=="user" and (.message.content|type)=="array") | .message.content[] | select(.type=="tool_result" and .is_error==true)] | length)"' "$f"
  if [ -d "$DIR/$id/subagents" ]; then
    echo "== subagents"
    for m in "$DIR/$id/subagents"/*.meta.json; do
      [ -e "$m" ] || continue
      t="${m%.meta.json}.jsonl"
      tok="?"; span="?"
      if [ -f "$t" ]; then
        tok="$(jq -rs '[.[] | select(.type=="assistant") | {r: .requestId, o: (.message.usage.output_tokens // 0)}] | unique_by(.r) | [.[].o] | add // 0' "$t")"
        span="$(jq -rs '[.[] | select(.timestamp != null) | .timestamp] | "\(.[0][0:19] // "?") .. \(.[-1][11:19] // "?")"' "$t")"
      fi
      jq -r --arg tok "$tok" --arg span "$span" '"\(.agentType) [\(.model // "default")] finished=\(.finished // false) output_tokens=\($tok) \($span) :: \(.description // "")"' "$m"
    done
  fi
  ;;
*)
  sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
  ;;
esac
