#!/usr/bin/env bash
# Proves an agent's GitHub isolation without printing a secret. Read-only on GitHub.
# Usage: .claude/tools/agent-github/check.sh {lead|marketer}
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
. "$here/env.sh"
agent_github_env "${1:-}"

ok() { printf '  ✅ %s\n' "$*"; }
bad() { printf '  ❌ %s\n' "$*"; fail=1; }
fail=0
echo "role $SHOKO_AGENT_ROLE, expected identity $SHOKO_AGENT_GITHUB"

case "$(gh auth token 2>/dev/null)" in
  ghs_*) ok "gh holds an app installation token (ghs_), not a user token" ;;
  "") bad "gh has no token" ;;
  *) bad "gh holds a token that is not an installation token" ;;
esac
repos="$(gh api /installation/repositories --jq '[.repositories[].full_name]|join(",")')"
[ "$repos" = "krmrn42/shoko" ] && ok "the token reaches only krmrn42/shoko" || bad "the token reaches: $repos"
gh api "repos/krmrn42/shoko/pulls?per_page=1" --jq length >/dev/null && ok "gh can read pull requests" || bad "gh cannot read pull requests"
gh api "repos/krmrn42/shoko/actions/runs?per_page=1" --jq .total_count >/dev/null && ok "gh can read CI runs" || bad "gh cannot read CI runs"
[ "$(git config user.name)" = "$SHOKO_AGENT_GITHUB" ] && ok "git commits as $(git config user.name) <$(git config user.email)>" || bad "git identity is $(git config user.name)"
git ls-remote --heads git@github.com:krmrn42/shoko.git main >/dev/null 2>&1 \
  && ok "an SSH remote URL is rewritten to HTTPS and authenticates with the app token" || bad "an SSH remote URL does not work"
# An explicit port escapes the insteadOf rewrite, so this reaches core.sshCommand, which must refuse.
git ls-remote ssh://git@github.com:22/krmrn42/shoko.git </dev/null >/dev/null 2>&1 \
  && bad "SSH still reaches github.com" || ok "SSH to github.com is refused"
[ -z "${SSH_AUTH_SOCK:-}" ] && ok "no SSH agent in the environment" || bad "SSH_AUTH_SOCK is set"
# Review H1: with no app token, gh must fail, never fall back to the owner's keyring login.
t="$(mktemp -d)"; printf 'github.com:\n    oauth_token: \n    user: none\n' > "$t/hosts.yml"
GH_CONFIG_DIR="$t" gh api user >/dev/null 2>&1 \
  && bad "with an empty token gh still authenticates (keyring fallback)" || ok "with no app token gh has no other credential"
rm -rf "$t"
exit "$fail"
