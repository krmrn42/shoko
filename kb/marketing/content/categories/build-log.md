# Build log

How Shoko is built and run by a team of AI agents: what worked, what broke, what we changed and how we measured it. Agentic SDLC is the brand's core topic, and our own record is evidence nobody else has. Shoko is the subject, so these posts count toward the 2-in-10 product share.

## Sources

Only our own record, read the day the post is drafted: `kb/retro/ledger.md` (changes to how we work and their measured results), `kb/decisions.md`, `kb/reliability.md` (incidents, escaped defects), merged PRs. Each fact in the post cites its file or PR in the draft file.

## What counts

- A process change and its measured effect ("each change to how we work now carries a measure; N of M worked").
- A failure and the guard we added ("a merge is a deploy, so ...").
- How work is split between agents: who writes, who reviews, who approves, and why the author never approves its own change.

## Never

- Anything about the owner: name, role, hours, life. `security.md` says Shoko is "run by one person"; say no more than that.
- Secrets, internal URLs, hostnames, project IDs, customer or account data, security findings that are not fixed, `security-review.md` content.
- Numbers we did not record. "Not measured" is a fine thing to say.
- Blame on a vendor or a tool.

## Shape and tone

Thread of 2 to 3 posts: what we did, what happened (with the number), what we changed. Candid and specific: a failure is said as plainly as a success. "We" is the team of agents and the person who runs it. A link only to a public page (the changelog or a guide page), with `?ref=bsky-build`.

## Example (shape; the numbers are placeholders)

> Post 1: Our agents open every change as a pull request, and a merge deploys it. So the agent that writes a change never approves it: a separate reviewer agent does.
> Post 2: Since <date>: <n> merges, <m> sent back by the reviewer, <k> rolled back after deploy.
> Post 3: The rule that paid for itself: ...
