# Claude Code working directories: `--add-dir`, `/add-dir`, `additionalDirectories`

Read 2026-12-03 for #335 (blocks #138, the problem page "Claude Code across many repos: three ways"). Every page was fetched in its `.md` form from code.claude.com and read in full by search; none is JS-only.

Legend: **FACT** = quoted from the page named. **INFERENCE** = my reading, not stated by the docs. Docs change without notice; re-read before the page ships if more than a few weeks pass. The docs state no version for these features except where noted below.

## 1. Facts

Pages: `permissions` = https://code.claude.com/docs/en/permissions.md ; `large-codebases` = https://code.claude.com/docs/en/large-codebases.md ; `memory` = https://code.claude.com/docs/en/memory.md ; `cli-reference` = https://code.claude.com/docs/en/cli-reference.md ; `commands` = https://code.claude.com/docs/en/commands.md ; `env-vars` = https://code.claude.com/docs/en/env-vars.md ; `settings` = https://code.claude.com/docs/en/settings.md.

| # | Fact | Page, section | Exact quote (read 2026-12-03) |
|---|---|---|---|
| F1 | Default: the launch directory | permissions, "Working directories" | "By default, Claude has access to files in the directory where you launched it. That directory is the session's primary working directory until you move the session with `/cd`." |
| F2 | Three ways to add one | permissions, "Working directories" | "**During startup**: use `--add-dir <path>` CLI argument"; "**During session**: use `/add-dir` command"; "**Persistent configuration**: add to `additionalDirectories` in settings files" |
| F3 | Same permission rules apply | permissions, "Working directories" | "Files in additional directories follow the same permission rules as the original working directory: they become readable without prompts apart from the network path check, and file editing permissions follow the current permission mode." |
| F4 | Flag grants read and edit, not configuration | cli-reference, flags table, `--add-dir` | "Add additional working directories for Claude to read and edit files. Grants file access; Claude Code doesn't discover most `.claude/` configuration from these directories. Validates that each path exists as a directory." |
| F5 | Command, same | commands, `/add-dir <path>` | "Add a working directory for file access. ... Most `.claude/` configuration isn't discovered from the added directory." |
| F6 | Settings key loads no configuration | permissions, "Additional directories grant file access, not configuration" | "Directories listed in `permissions.additionalDirectories` in a settings file grant file access only and don't load any of the configuration below." |
| F7 | Exceptions are for flag and command only | same | "These exceptions apply only to directories added with the `--add-dir` flag or the `/add-dir` command, including directories the Agent SDK adds through the flag." |
| F8 | Flag and command load skills, commands, subagents | same, table "Loaded from `--add-dir`" | Skills in `.claude/skills/`: "Yes, with live reload"; command files in `.claude/commands/`: "Yes, without live reload"; subagents in `.claude/agents/`: "Yes, without live reload" |
| F9 | Flag and command also load two settings keys | same, table | Settings: "`enabledPlugins` and `extraKnownMarketplaces` keys only." |
| F10 | `CLAUDE.md` only with the variable | same, table | "CLAUDE.md files, `.claude/rules/`, and `CLAUDE.local.md`": "Only when `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` is set. `CLAUDE.local.md` additionally requires the `local` setting source, which is enabled by default" |
| F11 | The same, per method, as a table | large-codebases, "Grant access across packages or repositories" | Rows: "`additionalDirectories` setting | Never | Never"; "`--add-dir` flag or `/add-dir` command | Only with the environment variable below | Yes" (columns: loads CLAUDE.md and rules; loads skills) |
| F12 | The variable has no effect on the settings key | same | "The environment variable has no effect on directories listed in the `additionalDirectories` setting." |
| F13 | What the variable loads | env-vars, `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` | "Set to `1` to load memory files from directories specified with `--add-dir`. Loads `CLAUDE.md`, `.claude/CLAUDE.md`, `.claude/rules/*.md`, and `CLAUDE.local.md`. By default, additional directories do not load memory files" |
| F14 | Default: not loaded | memory, "Load from additional directories" | "By default, CLAUDE.md files from these directories are not loaded." |
| F15 | Same mechanism covers another repository | large-codebases, "Grant access across packages or repositories" | "The same mechanism grants access to a separately checked-out repository." |
| F16 | Relative paths resolve against the start directory | same | "Relative paths resolve against the directory you start Claude from." (said of the `additionalDirectories` example; the page does not repeat it for `--add-dir ../shared`, which uses the same form) |
| F17 | `CLAUDE.md` loading from the working directory, parents, subdirectories | large-codebases, "Layer CLAUDE.md files by directory" | "Claude Code loads every CLAUDE.md file from your working directory and every parent directory at launch, then loads each subdirectory's file on demand." |
| F18 | When "on demand" happens | memory, "How CLAUDE.md files load" | "Claude Code loads each one once Claude reads, writes, or edits another file in that subdirectory." |
| F19 | Parents load at launch | memory, "How CLAUDE.md files load" | "Claude Code loads `CLAUDE.md` and `CLAUDE.local.md` from your current working directory and every directory above it." |
| F20 | Team can commit the key | large-codebases, same section | "For sibling directories that everyone in this area needs, commit `additionalDirectories` to `.claude/settings.json`." |
| F21 | A committed project key waits for trust | permissions, "Project allow rules and workspace trust" | "`permissions.allow` rules and `permissions.additionalDirectories` entries in a project's `.claude/settings.json` grant capability, so Claude Code applies them only after you accept the workspace trust dialog for that folder." |
| F22 | Trust prompt on flag and command | permissions, "Working directories", note | "If you use `claude --add-dir` or `/add-dir` in an interactive terminal session to add a folder your workspace trust doesn't cover, Claude Code asks you to trust it first. Requires Claude Code v2.1.326 or later." |
| F23 | Network paths refused | permissions, "Working directories" | "You can't add most network paths, such as the UNC share `\\server\share`, as working directories" |
| F24 | `--bare` still loads `--add-dir` skills | cli-reference, `--bare` | "Skills in a directory you pass with `--add-dir` still load." |

## 2. Inferences (not stated by the docs)

- I1. "Each repository must already be cloned on every engineer's machine": a directory has to exist on disk (F4: "Validates that each path exists as a directory"), so each machine needs its clone. The docs never say this about teams.
- I2. "Relative paths in a committed setting assume the same layout": follows from F16 and F20 (the path is resolved from where Claude starts), so a committed `../web` works only if teammates' checkouts sit alike. The docs do not warn of it.
- I3. "Covers code on disk, not your wiki or tickets": follows from F4 (files only). Not stated.
- I4. "No extra cost": the docs list no charge for the feature; I did not check any plan page. Not verified.
- I5. A workspace root with repos as subfolders gets each repo's `CLAUDE.md` loaded on demand (F17, F18), but only for repos Claude touches. The docs describe subdirectories in general, not submodules or separate git repos.

## 3. Verdict table for #138 "Page copy" (Claude Code sentences only)

Source of the sentences: the "Page copy" block of #138's body, read 2026-12-03.

| # | Sentence in #138 | Verdict | Basis and current wording |
|---|---|---|---|
| 1 | "By default, Claude Code reads the folder you start it in." | supported (wording differs) | F1: "Claude has access to files in the directory where you launched it." Suggest "has access to" for "reads". |
| 2 | "Start with `claude --add-dir ../other-repo`, run `/add-dir` inside a session, or list paths under `permissions.additionalDirectories` in a settings file." | supported | F2, F4, F5. The settings key is `permissions.additionalDirectories` (cli-reference links it as `settings-reference#permissions-additionaldirectories`). |
| 3 | "Claude can then read and edit files there, under the same permission rules as the folder you started in" | supported | F3, F4. Nuance: reads need no prompt; edits follow the current permission mode. |
| 4 | Link `permissions#working-directories` | supported | Heading "Working directories" exists. |
| 5 | "It grants file access, not configuration." | supported | Section title "Additional directories grant file access, not configuration" (F4). |
| 6 | "Directories in the settings key load no configuration at all." | supported | F6, F11, F12. Caveat: F9 lists no exception for the settings key either. |
| 7 | "With `--add-dir` or `/add-dir`, skills, commands and subagents load" | supported | F7, F8. Also loaded, not on the page: `enabledPlugins` and `extraKnownMarketplaces` keys (F9). |
| 8 | "the directory's `CLAUDE.md` loads only if you set `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`" | supported | F10, F13, F14. The variable also loads `.claude/CLAUDE.md`, `.claude/rules/*.md` and `CLAUDE.local.md`. |
| 9 | Link `permissions#additional-directories-grant-file-access-not-configuration` | supported | Heading exists with that slug. |
| 10 | "Claude can edit across repos" (Good: no extra cost, always current, and Claude can edit across repos) | supported for "edit across repos" (F4, F15); "no extra cost" not verified (I4) | "always current" is about disk, not a Claude Code claim. |
| 11 | "each repository must already be cloned on the machine of every engineer who needs it" | not found (inference I1) | Docs say only that the path must exist. |
| 12 | "relative paths in a committed setting assume the same layout" | not found (inference I2) | Supported by F16 and F20 together; no docs warning. |
| 13 | "it covers code on disk, not your wiki or tickets" | not found (inference I3) | Follows from F4. |
| 14 | "Start Claude Code at the root. It loads `CLAUDE.md` files from the working directory and every parent at launch, and each subdirectory's file on demand" | supported | F17, F19. Current wording: "every CLAUDE.md file from your working directory and every parent directory at launch, then loads each subdirectory's file on demand." |
| 15 | Link `large-codebases#layer-claude-md-files-by-directory` | supported | Heading "Layer CLAUDE.md files by directory" exists. |
| 16 | "Good: one place ... Claude can edit and run tests across repos" | not found | Docs say nothing about workspace-root repos or running tests. Product-side claim, not a docs claim; drop the Claude Code attribution or leave uncited. |
| 17 | Table cell "A flag, a command or a settings key" | supported | F2. |
| 18 | Closing: "add a close sibling with `--add-dir`" | supported | F15 ("sibling" appears in large-codebases: "grant access to the sibling directory"). |
| 19 | Meta description: "`--add-dir`, a workspace-root repo ..." | supported (names a real flag) | F4. |
| 20 | Section 2 "submodules or a clone script ... root `CLAUDE.md` that says what each repo is" | not found | Docs do not describe submodules or meta-repos for this purpose; I5. |

No sentence is marked "changed": none states something the docs now contradict.

## 4. Not found

- A statement that relative paths for `--add-dir` / `/add-dir` resolve against the start directory. Only the settings-key example says it (F16); the flag example `claude --add-dir ../shared` implies it. What `/add-dir ../x` resolves against after `/cd` is not stated on the pages read.
- Any statement on cost of the feature, or on needing a clone per teammate (I1, I4).
- Any docs page on submodules, meta-repos or workspace-root layouts as a recommended pattern.
- Whether a nested git repository's `CLAUDE.md` loads on demand like any subdirectory (I5).

## 5. Documentation gaps and inconsistencies

- `memory` "Load from additional directories" names only the `--add-dir` flag ("The `--add-dir` flag gives Claude access ..."); `/add-dir` is not named there, while `permissions`, `large-codebases` and `env-vars` ("directories specified with `--add-dir`") treat the command alike. The page copy's pairing of flag and command follows `permissions` and `large-codebases`.
- `large-codebases` says directories added by the flag load skills "Yes" with no live-reload note; `permissions` adds "with live reload" and lists commands and subagents as not live. Not a contradiction, but the shorter table omits subagents and commands.
- The version gate for the trust prompt (v2.1.326) is stated; no version is stated for the rest, so "current Claude Code" is the only safe scope.
- `permissions` says `additionalDirectories` entries in project settings take effect only after the trust dialog (F21): a committed key is not active for a teammate until they accept trust. #138 does not mention it; worth one clause if the page recommends committing the key.

## 6. Recommendation

#138 can ship its section 1 and the `CLAUDE.md`-loading sentence as written. Before it ships: (a) say "has access to" in the opening line; (b) mark sentences 11 to 13 and 16 and 20 as the marketer's own reasoning and keep them out of the Sources table; (c) optionally add the trust note (F21, F22) and the extra files the variable loads (F13). Re-read the three key pages on the day the page ships.
