#!/usr/bin/env bash
# Write the Markdown report of one `infra/deploy.sh --plan` run: the check's summary
# (.github/workflows/terraform-plan.yml) and the pull request comment, which the default
# branch's copy of this script writes (.github/workflows/terraform-plan-comment.yml). Issue #330.
#
#   infra/plan-report.sh OUTPUT EXIT_CODE HEAD_SHA RUN_URL [MAX_CHARS] [NOTE]
#
# OUTPUT is the run's combined output; EXIT_CODE is its exit code (terraform plan
# -detailed-exitcode: 0 no changes, 2 changes, anything else failed; empty: it did not run).
# Both come from the pull request's own run, so they are treated as text: OUTPUT is read only
# if it is a regular file, backticks in it become apostrophes (nothing can close the code block
# early), and an exit code that is not a number is reported as such. Run the default branch's
# or the base commit's copy of this script, never the pull request's. NOTE, if given, is Markdown placed under the summary line.
# The report opens with a marker line, so the workflow finds its own comment again. The plan
# is quoted in full without Terraform's progress lines (Refreshing, Reading, Read complete),
# which stay in the run's log. If the report would pass MAX_CHARS (default 60000; GitHub
# takes 65536 in a comment), the middle of the plan is cut and the report says so.
set -euo pipefail

out="$1" rc="$2" sha="$3" run_url="$4" max="${5:-60000}" note="${6:-}"
marker='<!-- terraform-plan -->'

plan=""
if [[ -L $out || (-e $out && ! -f $out) ]]; then
  # Never follow a link: it could point the report at something on the runner.
  plan="(the output is not a regular file, so it is not shown)"
elif [[ -f $out ]]; then
  plan="$(grep -Ev ': (Refreshing state\.\.\.|Reading\.\.\.|Read complete after )' "$out" | tr '`' "'" || true)"
fi
[[ $rc =~ ^[0-9]*$ ]] || rc="not a number"

case "$rc" in
  0) summary="**No changes.** Production matches this commit's configuration." ;;
  2)
    line="$(printf '%s\n' "$plan" | grep -E '^Plan: ([0-9]+ to (import|add|change|destroy)(, )?)+\.$' | tail -n1 || true)"
    summary="**${line:-Changes to outputs only.}**"
    ;;
  "") summary="**The plan did not run.** A step before it failed, for example sign-in for someone who may not plan (\`var.plan_actor_ids\` in \`infra/plan.tf\`); see the run." ;;
  *)
    first_error="$(printf '%s\n' "$plan" | grep -m1 -E '^(│ *)?(Error|ERROR): ' | sed -E 's/^│ *//' || true)"
    summary="**The plan failed** (exit code $rc)${first_error:+: \`${first_error}\`}"
    ;;
esac

head_text="$marker
## Terraform plan against production

$summary
${note:+
$note
}
Commit \`${sha:0:12}\` (the pull request's head), planned with the image tags production runs now, so image updates are not shown. [The run]($run_url) has the full log. Read only: computed as \`terraform-planner\` with \`-lock=false\` (\`infra/plan.tf\`)."

body="${plan:-(no output)}"
# What the frame around the plan costs, plus room for the cut notice.
budget=$((max - ${#head_text} - 400))
if ((${#body} > budget)); then
  ((budget > 0)) || budget=0
  keep_tail=$((budget / 2 < 3000 ? budget / 2 : 3000))
  keep_head=$((budget - keep_tail))
  cut=$((${#body} - keep_head - keep_tail))
  body="${body:0:keep_head}

[... $cut characters cut here; the whole plan is in the run's log ...]

${body:${#body}-keep_tail}"
fi

printf '%s\n\n<details><summary>Plan output</summary>\n\n````text\n%s\n````\n\n</details>\n' "$head_text" "$body"
