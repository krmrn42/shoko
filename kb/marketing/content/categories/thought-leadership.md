# Thought leadership

A position on how teams should build with AI agents, argued from evidence. It earns trust by being specific and right, not by being loud. Shoko is never named; the position stands without it.

## Topics

The `brand.md` "We speak on" list, as claims rather than tips:

- Agentic SDLC: what agents should own in review, CI and triage; what must stay with a human, and why.
- Search for agents: why context is a retrieval problem; freshness, precision and cost as trade-offs.
- MCP design: tool shape, errors an agent can recover from, read-only by credential, auth for remote servers.
- System design for agent infrastructure: tenancy, sync, rate limits, idempotency.

## Shape

| Surface | Shape |
|---|---|
| Bluesky thread (3 posts) | Post 1: the claim, stated plainly. Post 2: the evidence: a spec line, a measurement, a failure we saw. Post 3: when the claim stops holding, and what to do then |
| Site guide page | When the argument needs a worked example or a comparison; one page every 2 weeks at most (`surfaces.md`) |

## Tone

Bold and confident (`brand.md`, "Voice"): the conclusion first, no stack of hedges. Confident because it is checked. One "it depends" at most, and it names what it depends on.

## Never

- A position on a person, a company or a competitor's product. Argue for a practice, not against someone.
- A prediction about the industry ("in two years every team will ..."). Say what is true now and what follows from it.
- A claim we cannot back with a source or our own record. If our evidence is one case, say it is one case.

## Example (shape)

> Post 1: Read-only belongs to the credential, not to the tool description. An agent can be talked into calling any tool it has; it cannot use a scope its token lacks.
> Post 2: (the evidence: the spec says annotations are hints, link)
> Post 3: (the limit: some vendors have no read-only scope; then a separate account with read access only)
