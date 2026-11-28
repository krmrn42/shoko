#!/usr/bin/env bash
# Digest of Claude Code session transcripts, for the `retro` agent: a readable timeline of what
# the owner said, what the session answered, which tools and agents it used, what failed and
# what it cost. The transcripts are megabytes of JSON lines; this prints kilobytes of text.
#
#   session-digest.sh list [--dir <project dir>]
#       one line per session, oldest first: id, first and last timestamp, turns, subagents
#   session-digest.sh show <session id> [--since <timestamp>] [--agent <agent id>] [--dir <project dir>]
#       the timeline of one session, or with --agent of one of its subagents (ids are in the
#       "subagents" list that show prints). --since keeps only what happened after a UTC
#       timestamp written YYYY-MM-DDTHH:MM:SS, as the timeline prints it.
#
# Lines: OWNER (typed by the owner), REPORT (a subagent's report coming back), SESSION (what
# the session said), TOOL, AGENT (a subagent started), ERROR (a failed tool call), TURN, COMPACT.
# Default project dir: the lead's worktree,
#   ~/.claude/projects/-home-data-repos-github-com-krmrn42-shoko--claude-worktrees-lead
# Reads only. Long texts are cut (owner 700, others 200 to 400 characters).
# Token counts are output tokens of the model: a measure of work done, not the bill.
# The transcript format belongs to Claude Code and may change: a session that yields no
# record is an error, never an empty digest.
set -euo pipefail

DIR="$HOME/.claude/projects/-home-data-repos-github-com-krmrn42-shoko--claude-worktrees-lead"
cmd="${1:-}"; [ $# -gt 0 ] && shift
id=""; since=""; agent=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --since) since="$2"; shift 2 ;;
    --agent) agent="$2"; shift 2 ;;
    -*) echo "error: unknown option $1" >&2; exit 2 ;;
    *) id="$1"; shift ;;
  esac
done
command -v jq >/dev/null || { echo "error: jq not found" >&2; exit 2; }
[ -d "$DIR" ] || { echo "error: no such project dir: $DIR" >&2; exit 1; }
if [ -n "$since" ] && ! [[ "$since" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$ ]]; then
  echo "error: --since must be UTC, written YYYY-MM-DDTHH:MM:SS (got '$since')" >&2; exit 2
fi

TOTALS='
  . as $all
  | ([$all[] | select(.type=="assistant") | {r: .requestId, o: (.message.usage.output_tokens // 0)}] | unique_by(.r)) as $u
  | "requests=\($u | length)  output_tokens=\([$u[].o] | add // 0)",
    "tool calls: " + ([$all[] | select(.type=="assistant") | .message.content[]? | select(.type=="tool_use") | .name] | group_by(.) | map("\(.[0])=\(length)") | join(" ")),
    "tool errors=\([$all[] | select(.type=="user" and (.message.content|type)=="array") | .message.content[] | select(.type=="tool_result" and .is_error==true)] | length)"'

case "$cmd" in
list)
  ls "$DIR"/*.jsonl >/dev/null 2>&1 || { echo "error: no session in $DIR" >&2; exit 1; }
  for f in "$DIR"/*.jsonl; do
    sid="$(basename "$f" .jsonl)"
    subs=0
    if [ -d "$DIR/$sid/subagents" ]; then subs="$(find "$DIR/$sid/subagents" -name '*.meta.json' | wc -l)"; fi
    jq -rs --arg sid "$sid" --arg subs "$subs" '
      [.[] | select(.timestamp != null) | .timestamp] as $t
      | "\($t[0][0:19] // "?") .. \($t[-1][0:19] // "?")  \($sid)  turns=\([.[] | select(.type=="system" and .subtype=="turn_duration")] | length)  subagents=\($subs)"' "$f"
  done | sort
  ;;
show)
  [ -n "$id" ] || { echo "usage: session-digest.sh show <session id> [--since <timestamp>] [--agent <agent id>]" >&2; exit 2; }
  if [ -n "$agent" ]; then f="$DIR/$id/subagents/${agent#agent-}"; f="${f%/*}/agent-${f##*/}.jsonl"; else f="$DIR/$id.jsonl"; fi
  [ -f "$f" ] || { echo "error: no such transcript: $f" >&2; exit 1; }
  out="$(jq -r --arg since "$since" --arg sub "$agent" '
    def cut($n): tostring | gsub("\\s+"; " ") | if length > $n then .[0:$n] + " […]" else . end;
    select(.timestamp != null and ($since == "" or .timestamp[0:19] > $since))
    | select($sub != "" or .isSidechain != true)
    | .timestamp[0:19] as $ts
    | if .type == "user" and (.message.content | type) == "string" then
        if .isCompactSummary == true then "\($ts) COMPACT context was summarised here"
        elif .origin.kind == "peer" then "\($ts) REPORT  from agent-\(.origin.from // "?"): \(.message.content | split("The report follows:") | .[-1] | cut(600))"
        elif .isMeta == true or .origin.kind == "task-notification" then empty
        elif $sub != "" then "\($ts) BRIEF   \(.message.content | cut(700))"
        else "\($ts) OWNER   \(.message.content | cut(700))" end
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
      else empty end' "$f")"
  [ -n "$out" ] || { echo "error: no record read from $f (since='$since'): nothing after that time, or the format changed" >&2; exit 1; }
  printf '%s\n' "$out"
  echo
  echo "== totals (the whole transcript, whatever --since says)"
  jq -rs "$TOTALS" "$f"
  if [ -z "$agent" ] && [ -d "$DIR/$id/subagents" ]; then
    echo "== subagents (the whole session; read one with --agent <id>)"
    for m in "$DIR/$id/subagents"/*.meta.json; do
      [ -e "$m" ] || continue
      t="${m%.meta.json}.jsonl"
      aid="$(basename "$m" .meta.json)"
      stats="output_tokens=? errors=? ?"
      if [ -f "$t" ]; then
        stats="$(jq -rs '
          ([.[] | select(.type=="assistant") | {r: .requestId, o: (.message.usage.output_tokens // 0)}] | unique_by(.r) | [.[].o] | add // 0) as $tok
          | ([.[] | select(.type=="user" and (.message.content|type)=="array") | .message.content[] | select(.type=="tool_result" and .is_error==true)] | length) as $err
          | ([.[] | select(.timestamp != null) | .timestamp]) as $ts
          | "output_tokens=\($tok) errors=\($err) \($ts[0][0:19] // "?") .. \($ts[-1][11:19] // "?")"' "$t")"
      fi
      jq -r --arg aid "$aid" --arg stats "$stats" '"\($aid) \(.agentType) [\(.model // "default")] finished=\(.finished // false) \($stats) :: \(.description // "")"' "$m"
    done
  fi
  ;;
*)
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
  ;;
esac
