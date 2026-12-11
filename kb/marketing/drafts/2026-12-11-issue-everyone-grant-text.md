Filed by: marketer, https://github.com/krmrn42/shoko/blob/main/kb/marketing/drafts/2026-12-11-issue-everyone-grant-text.md (daily run 2026-12-11; found by the second review of #543)

## Why

Verified on `origin/main`, 2026-12-11:

- D25, `kb/decisions.md:168`: "'Who can read it' is removed from this screen; a new GitHub library is granted to the Everyone group." Grants are edited on the library page afterwards.
- `apps/web/content/pages/security.md:16`: "A new library is granted to the Everyone group unless you untick it when you add it."
- `apps/web/content/docs/teams-and-access.md:33`: "When you add a library, **Everyone** is ticked by default, which grants the library to that group. Untick it to grant the library to chosen groups only, or remove the grant later from the library's page."
- The GitHub add flow has no such tick box: `apps/web/lib/github/link.ts:334` ("D25: no 'Who can read it' at creation. Everyone in the organization"); the checklist form says so at `github-repositories-form.tsx:157`.
- The token form for Jira, Confluence, Notion and Linear still has it: `apps/web/app/(app)/app/libraries/new/add-library-form.tsx:103` ("Who can read it") and `:113` (`<Checkbox name="everyone" defaultChecked />`). So the two sentences are false for GitHub libraries only.
- Already correct: `apps/web/content/docs/sources/github.md:29` and `docs/quickstart.md:31`. No match in `kb/launch/copy.md` or `kb/marketing/messaging.md`.

Inferred, not verified: the OAuth connection flow (`connection-resources-form.tsx:230`) also grants Everyone with no choice. No such connection is live in production yet, so the wording below does not name it.

GitHub is the source we promote, so the security page currently describes a choice the main path does not offer.

## Proposal

`apps/web/content/pages/security.md:16`
- Old: "A new library is granted to the Everyone group unless you untick it when you add it."
- New: "A new GitHub library is granted to the Everyone group. For sources added with a token, you can untick Everyone when you add the library. You can change a library's grants later on its page."

`apps/web/content/docs/teams-and-access.md:33`
- Old: "When you add a library, **Everyone** is ticked by default, which grants the library to that group. Untick it to grant the library to chosen groups only, or remove the grant later from the library's page."
- New: "A new GitHub library is granted to **Everyone**. For sources you add with a token, **Everyone** is ticked by default under **Who can read it**; untick it to grant the library to chosen groups only. For any library, you can change the grants later on the library's page."

## Done when

- Both sentences above are replaced, and nothing else on either page changes.
- `grep -rn "untick" apps/web/content` shows only true statements (`docs/sources/github.md:23` and `docs/troubleshooting.md:103` are about the free-plan repository count and are true).
- The new text agrees with `docs/sources/github.md:29` and `docs/quickstart.md:31`.

## Not in this issue

- Any change to the add-library form or to the default grant (D25).
- Whether the OAuth connection flow should offer the choice.
- `kb/` files (the marketer's own).
