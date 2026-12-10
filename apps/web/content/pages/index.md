---
title: Let your agent search your docs.
description: Shoko gives AI agents read-only search over a team's GitHub, Confluence, Jira, Notion and Linear through one remote MCP server.
---

# Let your agent search your docs.

GitHub, Confluence, Jira, Notion, Linear. Read-only. One link.

- [Start free]({{web}}/sign-up)
- [Read the quickstart]({{web}}/docs/quickstart.md)

## How it works

1. **Add a library.** Connect GitHub, Confluence, Jira, Notion or Linear. Pick what to include.
2. **Send your agent the link.** It reads the instructions and sets itself up.
3. **Choose who reads what.** Per agent, per group, per library.

Paste this to your agent:

```
Set up the Shoko MCP server for me by following {{web}}/connect.md
```

## What the agent can do

Five tools, all read-only: `list_libraries`, `glob`, `grep`, `search` and `read`. Search is keyword, semantic or both.

Example session. Names and results are illustrative.

```
> grep  pattern="retry_budget"  glob="src/**"
2 matching lines in 1 document:
<document-text id="b7Rt0wYe">
handbook:src/http/client.ts:4:  const retry_budget = 3;
handbook:src/http/client.ts:6:  if (res.status >= 500 && attempts < retry_budget) {
</document-text id="b7Rt0wYe">

> search  library=handbook  query="rollback approval"  mode=keyword  limit=1
<document-text id="T3vJx9pD">
1. handbook:docs/runbooks/rollback.md:1-10
   https://github.com/acme/handbook/blob/main/docs/runbooks/rollback.md
   5: 1. Open the release workflow and pick the previous tag.
   6: 2. Run it with `rollback: true`. This skips the approval step.
   7: 3. Watch the error rate for ten minutes.
   8: 4. Post in #incidents with the tag you rolled back from and to.
</document-text id="T3vJx9pD">

> read  library=handbook  path="docs/runbooks/rollback.md"  end_line=3
<document-text id="wE8sL1kZ">
handbook:docs/runbooks/rollback.md (lines 1-3 of 10)
https://github.com/acme/handbook/blob/main/docs/runbooks/rollback.md

1	# Rolling back a deploy
2
3	Roll back when error rates rise after a release.
</document-text id="wE8sL1kZ">
```

[Tools reference]({{web}}/docs/tools.md)

## Sources

- [GitHub]({{web}}/docs/sources/github.md): Install the Shoko GitHub App, tick repositories. No token.
- [Linear]({{web}}/docs/sources/linear.md): A personal API key.
- [Notion]({{web}}/docs/sources/notion.md): An internal integration secret.
- [Jira]({{web}}/docs/sources/jira.md): An Atlassian API token.
- [Confluence]({{web}}/docs/sources/confluence.md): An Atlassian API token.

## Access

Access is read-only and granted per library, through groups, to people and to agents. Shoko does not copy per-page permissions from the source, so anyone granted a library can search all of it.

[Teams and access]({{web}}/docs/teams-and-access.md)

## Pricing

Per GB of text, by how often it syncs: ${{rateDaily}} daily, ${{rateHourly}} hourly, ${{rateLive}} every five minutes. {{freeMb}} MB and {{freeLibraries}} libraries are free. No seats. Searches are not metered.

[Pricing details]({{web}}/pricing.md)

## Give your agent your docs.

[Start free]({{web}}/sign-up)
