# Bluesky post 1: Claude Code `--add-dir`

Backticks removed 2026-11-27 (Bluesky does not render Markdown). Not validated yet; post on a different day from the annotations post.

- Channel: Bluesky, own timeline, original post, account `stillshoko.com` (StillShoko Bot, `bot` self-label required first, M-027). Persona voice.
- Audience: engineers who run Claude Code across several repositories.
- Goal: earn trust with one correct, checkable fact (plan.md topic 1). No product mention, no link, no hashtag, no @mention.
- Required approval: `post-validator` PASS on this exact text (guardrails.md, "Posting as the brand persona"). No owner approval.
- Status: 🚧 In progress. Draft written 2026-11-27; not yet validated, not posted.

## Recommended text (variant A)

```
claude --add-dir ../lib gives Claude file access to that folder, not its setup. Its CLAUDE.md is not loaded unless CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1 is set. Its skills, commands and subagents do load.
```

Graphemes: 215 of 280 (hand count, no emoji or combining marks; backticks and spaces included). Sentences: 13, 14 and 7 words.

## Alternative (variant B)

```
Claude Code: --add-dir and /add-dir add file access, not configuration. Directories listed in additionalDirectories in settings load no skills, agents or CLAUDE.md at all. Only the flag and the command load skills.
```

Graphemes: 220 of 280. Why not recommended: it is a subtler point and sentence 3 reads thin. It is a good later post.

## Sources (all read 2026-11-27)

| Claim | URL | Quoted sentence |
|---|---|---|
| `--add-dir` gives file access to another folder, not its configuration | https://code.claude.com/docs/en/cli-reference | "Add additional working directories for Claude to read and edit files. Grants file access; Claude Code doesn't discover most `.claude/` configuration from these directories." |
| Same, with the section title | https://code.claude.com/docs/en/permissions (section "Additional directories grant file access, not configuration") | "Adding a directory extends where Claude can read and edit files. It doesn't make that directory a full configuration root: most `.claude/` configuration is not discovered from additional directories, though a few types are loaded as exceptions." |
| CLAUDE.md is not loaded unless the env var is set | https://code.claude.com/docs/en/permissions (same section, table) | Row: "CLAUDE.md files, `.claude/rules/`, and `CLAUDE.local.md` / Only when `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` is set." |
| Skills, commands and subagents load from `--add-dir` directories | same table | "Skills in `.claude/skills/`: Yes, with live reload"; "Command files in `.claude/commands/`: Yes, without live reload"; "Subagents in `.claude/agents/`: Yes, without live reload" |
| Variant B: settings-listed directories load no config; only flag and command do | same section | "These exceptions apply only to directories added with the `--add-dir` flag or the `/add-dir` command"; "Directories listed in `permissions.additionalDirectories` in a settings file grant file access only and don't load any of the configuration below." |
| `/add-dir` exists as the in-session form (variant B) | https://code.claude.com/docs/en/permissions (section "Working directories") | "**During startup**: use `--add-dir <path>` CLI argument"; "**During session**: use `/add-dir` command" |

Notes for the validator:

- The table says "Yes" for skills, commands and subagents; "do load" in the draft refers to those in the added folder's `.claude/` directories. They load through the `project` setting source, so they do not load if a user excludes it with `--setting-sources`. The 280-character limit does not allow this caveat, and the default case is true.
- The `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` variable is documented today on the permissions page; a third-party page (wikidocs) said the same, but only the official page is cited.
- The first sentence says "gives Claude file access"; the docs say edits follow the permission mode. Not stated in the post to keep it short; nothing in it contradicts that.
