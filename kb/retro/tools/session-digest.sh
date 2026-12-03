#!/usr/bin/env bash
# Digest of Claude Code session transcripts, for the `retro` agent: a readable timeline of what
# the owner said, what the session answered, which tools and agents it used, what failed and
# what it cost. The transcripts are megabytes of JSON lines; this prints kilobytes of text.
#
#   session-digest.sh list [--dir <project dir>]
#       one line per session, oldest first: first and last timestamp, id, the agent it ran as
#       (team-lead for the lead), turns, subagents
#   session-digest.sh show <session id> [--since <timestamp>] [--agent <agent id>] [--dir <project dir>]
#       the timeline of one session, or with --agent of one of its subagents (ids are in the
#       "subagents" list that show prints). --since keeps only what happened after a UTC
#       timestamp written YYYY-MM-DDTHH:MM:SS, as the timeline prints it.
#   session-digest.sh pushed <branch> [--dir <project dir>]
#       the sessions whose transcript, or one of whose subagents' transcripts, runs a command
#       holding both `git push` and the branch's name: the session that built a delivery made
#       outside the lead's session ("Cost of a ticket"). A push by a subagent is printed with the
#       subagent's id after the session's; `retro`'s own runs are skipped (R-028). Without --dir
#       it reads every project dir of this repository (~/.claude/projects/-home-data-repos-github-com-krmrn42*),
#       the parent dir and the marketing worktree's included
#   session-digest.sh refusals <session id> [--dir <project dir>]
#       per subagent, tool calls the harness refused because the agent is isolated in its
#       worktree ("This agent is isolated in the worktree ..."), out of its tool errors (R-022)
#
# These subcommands exist so a run never needs a loop or pipe over the transcript paths: the
# harness refuses such a command, because the paths contain "github".
#
# Lines: OWNER (typed by the owner; "(typed during a turn)" when it reached the session as a
# queued message while a turn ran, which no user record holds: R-038), REPORT (a subagent's report coming back), SESSION (what
# the session said), TOOL, AGENT (a subagent started), ERROR (a failed tool call), TURN, COMPACT.
# Default project dirs, both read: the lead's worktree (a session started by kb/lead/tools/start.sh)
# and the repository root (one started there with `claude --agent team-lead`):
#   ~/.claude/projects/-home-data-repos-github-com-krmrn42-shoko--claude-worktrees-lead
#   ~/.claude/projects/-home-data-repos-github-com-krmrn42-shoko
# --dir reads only the one given. A transcript still being written ends in a partial line; lines
# that are not JSON are skipped and counted, never fatal.
# Reads only. Long texts are cut (owner 700, others 200 to 400 characters).
# Token counts are output tokens of the model: a measure of work done, not the bill.
# The transcript format belongs to Claude Code and may change: a session that yields no
# record is an error, never an empty digest.
set -euo pipefail

P="$HOME/.claude/projects/-home-data-repos-github-com-krmrn42-shoko"
DIRS=("$P--claude-worktrees-lead" "$P")
cmd="${1:-}"; [ $# -gt 0 ] && shift
id=""; since=""; agent=""; dirset=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIRS=("$2"); dirset=1; shift 2 ;;
    --since) since="$2"; shift 2 ;;
    --agent) agent="$2"; shift 2 ;;
    -*) echo "error: unknown option $1" >&2; exit 2 ;;
    *) id="$1"; shift ;;
  esac
done
command -v jq >/dev/null || { echo "error: jq not found" >&2; exit 2; }
found=()
for d in "${DIRS[@]}"; do [ -d "$d" ] && found+=("$d"); done
[ ${#found[@]} -gt 0 ] || { echo "error: no such project dir: ${DIRS[*]}" >&2; exit 1; }
# Every transcript is read through this: one JSON record per line, partial or broken lines dropped.
records() { jq -cR 'fromjson? // empty' "$1"; }
skipped() { local n; n=$(( $(wc -l < "$1") - $(records "$1" | wc -l) )); [ "$n" -le 0 ] || echo "note: $n unreadable line(s) skipped in $(basename "$1") (still being written?)" >&2; }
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
  ls "${found[@]/%//}"*.jsonl >/dev/null 2>&1 || { echo "error: no session in ${found[*]}" >&2; exit 1; }
  for DIR in "${found[@]}"; do
    for f in "$DIR"/*.jsonl; do
      [ -e "$f" ] || continue
      sid="$(basename "$f" .jsonl)"
      subs=0
      if [ -d "$DIR/$sid/subagents" ]; then subs="$(find "$DIR/$sid/subagents" -name '*.meta.json' | wc -l)"; fi
      records "$f" | jq -rs --arg sid "$sid" --arg subs "$subs" '
        [.[] | select(.timestamp != null) | .timestamp] as $t
        | ([.[] | select(.type=="agent-setting") | .agentSetting] | last // "-") as $a
        | "\($t[0][0:19] // "?") .. \($t[-1][0:19] // "?")  \($sid)  agent=\($a)  turns=\([.[] | select(.type=="system" and .subtype=="turn_duration")] | length)  subagents=\($subs)"'
    done
  done | sort
  ;;
show)
  [ -n "$id" ] || { echo "usage: session-digest.sh show <session id> [--since <timestamp>] [--agent <agent id>]" >&2; exit 2; }
  DIR=""
  for d in "${found[@]}"; do [ -f "$d/$id.jsonl" ] && { DIR="$d"; break; }; done
  [ -n "$DIR" ] || { echo "error: no session $id in ${found[*]}" >&2; exit 1; }
  if [ -n "$agent" ]; then f="$DIR/$id/subagents/agent-${agent#agent-}.jsonl"; else f="$DIR/$id.jsonl"; fi
  [ -f "$f" ] || { echo "error: no such transcript: $f" >&2; exit 1; }
  skipped "$f"
  out="$(records "$f" | jq -r --arg since "$since" --arg sub "$agent" '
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
      elif .type == "attachment" and .attachment.type == "queued_command" and .attachment.commandMode == "prompt"
           and $sub == "" and (.attachment.prompt | type) == "string"
           and (.attachment.prompt | ltrimstr(" ") | test("^<(agent-message|task-notification)") | not) then
        "\($ts) OWNER   (typed during a turn) \(.attachment.prompt | cut(700))"
      elif .type == "system" and .subtype == "turn_duration" then
        "\($ts) TURN    \((.durationMs / 1000) | floor) s, \(.messageCount // "?") messages"
      else empty end')"
  [ -n "$out" ] || { echo "error: no record read from $f (since='$since'): nothing after that time, or the format changed" >&2; exit 1; }
  printf '%s\n' "$out"
  echo
  echo "== totals (the whole transcript, whatever --since says)"
  records "$f" | jq -rs "$TOTALS"
  if [ -z "$agent" ] && [ -d "$DIR/$id/subagents" ]; then
    echo "== subagents (the whole session; read one with --agent <id>)"
    for m in "$DIR/$id/subagents"/*.meta.json; do
      [ -e "$m" ] || continue
      t="${m%.meta.json}.jsonl"
      aid="$(basename "$m" .meta.json)"
      stats="output_tokens=? errors=? ?"
      if [ -f "$t" ]; then
        stats="$(records "$t" | jq -rs '
          ([.[] | select(.type=="assistant") | {r: .requestId, o: (.message.usage.output_tokens // 0)}] | unique_by(.r) | [.[].o] | add // 0) as $tok
          | ([.[] | select(.type=="user" and (.message.content|type)=="array") | .message.content[] | select(.type=="tool_result" and .is_error==true)] | length) as $err
          | ([.[] | select(.timestamp != null) | .timestamp]) as $ts
          | "output_tokens=\($tok) errors=\($err) \($ts[0][0:19] // "?") .. \($ts[-1][11:19] // "?")"')"
      fi
      jq -r --arg aid "$aid" --arg stats "$stats" '"\($aid) \(.agentType) [\(.model // "default")] finished=\(.finished // false) \($stats) :: \(.description // "")"' "$m"
    done
  fi
  ;;
pushed)
  [ -n "$id" ] || { echo "usage: session-digest.sh pushed <branch>" >&2; exit 2; }
  if [ -z "$dirset" ]; then
    found=(); for d in "${P%-shoko}"*/; do [ -d "$d" ] && found+=("${d%/}"); done
  fi
  n=0
  for DIR in "${found[@]}"; do
    for f in "$DIR"/*.jsonl "$DIR"/*/subagents/agent-*.jsonl; do
      [ -e "$f" ] || continue
      # retro's own runs name branches and "git push" in their searches: never the builder
      case "$f" in */subagents/*) [ "$(jq -r '.agentType // ""' "${f%.jsonl}.meta.json" 2>/dev/null)" != retro ] || continue ;; esac
      if records "$f" | jq -e --arg b "$id" 'select(.type=="assistant") | .message.content[]?
           | select(.type=="tool_use" and .name=="Bash") | .input.command // ""
           | select(test("git push") and contains($b))' >/dev/null; then
        case "$f" in
          */subagents/*) s="${f%/subagents/*}"; echo "$(basename "$s")  $(basename "$f" .jsonl)  $DIR" ;;
          *) echo "$(basename "$f" .jsonl)  $DIR" ;;
        esac
        n=$((n + 1))
      fi
    done
  done
  [ "$n" -gt 0 ] || { echo "no session pushes $id in ${found[*]}" >&2; exit 1; }
  ;;
refusals)
  [ -n "$id" ] || { echo "usage: session-digest.sh refusals <session id>" >&2; exit 2; }
  DIR=""
  for d in "${found[@]}"; do [ -d "$d/$id/subagents" ] && { DIR="$d"; break; }; done
  [ -n "$DIR" ] || { echo "error: no subagents for session $id in ${found[*]}" >&2; exit 1; }
  for m in "$DIR/$id/subagents"/*.meta.json; do
    [ -e "$m" ] || continue
    t="${m%.meta.json}.jsonl"; [ -f "$t" ] || continue
    c="$(records "$t" | jq -rs '
      [.[] | select(.type=="user" and (.message.content|type)=="array") | .message.content[]
       | select(.type=="tool_result" and .is_error==true)
       | (.content | if type=="string" then . else tostring end)] as $e
      | "refused=\([$e[] | select(.[0:80] | contains("This agent is isolated in the worktree"))] | length) errors=\($e | length)"')"
    jq -r --arg aid "$(basename "$m" .meta.json)" --arg c "$c" '"\($aid) \(.agentType) \($c) :: \(.description // "")"' "$m"
  done
  ;;
*)
  sed -n '2,/^set -euo/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'
  exit 2
  ;;
esac
