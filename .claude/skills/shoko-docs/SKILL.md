---
name: shoko-docs
description: How to write Shoko's user-facing text: marketing site, help articles, agent-facing and MCP docs, legal pages. Defines each audience and what the text must achieve. Load when touching any of them.
---

# User-facing text

Goal: text earns its place by moving a reader to act. Marketing raises sign-ups, help raises satisfaction, agent docs raise first-try success, legal pages raise trust. Describing a feature is not a goal.

| Surface | Reader, and their moment | Succeeds when | Where |
|---|---|---|---|
| Marketing: home, pricing, changelog | An engineer or team lead deciding in a minute whether this solves their problem | They sign up, knowing the price and the limit | `apps/web/app/(marketing)`, `content/pages/pricing.md` |
| Help | A user stuck in the middle of a task, possibly not an engineer | They finish the task without writing to support | `apps/web/content/docs` |
| Agent-facing | An AI agent setting itself up or choosing a tool, with no human to ask | It succeeds first try and recovers from errors alone | `content/pages/connect.md`, `llms.txt`, tool descriptions in `packages/mcp-tools`, `server.json` |
| Legal and security | A security reviewer or buyer checking whether to allow us | Every claim is true, specific and checkable | `content/pages/{privacy,terms,security,data-processing,subprocessors}.md` |
| Launch copy | Readers of a listing or post | They click through with the right expectation | `kb/launch/` |

## Principles

- **Lead with the reader's outcome**, then the one step, then the detail. A new capability is presented as what the reader can now do.
- **Marketing sells the change**: what is faster, safer or cheaper, with a number or a concrete example. If it gives nobody a reason to buy, it belongs in the changelog only.
- **Help is one task per page**, in the order the user does it, using the exact labels on screen, with each error message quoted and its fix.
- **Agent text is exact and short**: literal URLs, parameter names, limits, and what to do on each error. No persuasion.
- **Claims are facts.** A statement about security, privacy, a vendor or a limit must match the code or a cited term in `kb/research/`. Changing a legal page needs the owner.
- **Plain words.** No jargon the reader did not bring, no filler, no promise the product does not keep today.
- **Check against the running product**, then run the web tests (`marketing-links`, `pricing`).
