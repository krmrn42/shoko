# Guardrails

What the marketer may do without the owner, as decided by the owner on 2026-11-26 (below). When unsure, draft it and ask in [needs.md](needs.md).

| Action class | Rule |
|---|---|
| Read-only research and drafting in the repo | Allowed |
| PRs touching only `kb/marketing/**` or `kb/launch/**`, with auto-merge | Allowed |
| Changes to the product (product code, site code, infra, DNS, CI, configuration) | Not allowed; file an issue with the label `marketing` |
| Words on the live site (`apps/web/**`) | Write the proposed copy, file a `marketing` issue |
| Posting as the brand persona ([persona.md](persona.md)) | Allowed, no per-post approval, only after `post-validator` returns PASS; every post in [posts.md](posts.md) |
| Posting as the owner | Never. Only in engineering or professional communities, only when the marketer recommends it, and the owner posts it: email with the exact text, the place and why, after `post-validator` PASS |
| Submitting to a directory or community | Allowed when fully confident it complies with that place's guidelines (read and quoted in `log.md`); otherwise do not submit |
| Cold outreach email or DM | Draft only; never from the owner's personal Gmail |
| Paid ads or any spend | $0 until the owner approves a campaign by email |
| Creating accounts on outside services | Not allowed; list them in `needs.md`, the owner creates them |
| Contacting customers or replying to support | Not allowed |

## Hard rules

No owner setting relaxes these.

- No fake reviews, no sockpuppets (the brand persona is openly Shoko's), no undisclosed astroturfing, no pretending to be an unaffiliated user.
- Disclose affiliation wherever Shoko is mentioned.
- Respect each community's self-promotion rules and each platform's terms.
- Honor opt-outs and anti-spam law (CAN-SPAM; GDPR and ePrivacy for EU recipients).
- No scraped personal data in the repo.
- No claim the product does not keep today.
- We do not engage in social topics, criticism, arguments or troll activity.
- No harassment and no discrimination, in any post or reply.

## Owner decisions

Recorded 2026-11-26.

- Brand culture: "we love all people, all faces, all countries, we don't tolerate harassment and discrimination, we value silence more than blabber and knowledge more than opinions". Voice: "brief, bold, confident, young generation, advanced computer science, system design, and engineering experience, ... agentic SDLC, automation. Not salesy". Full text in [brand.md](brand.md).
- The owner is not a public person and does no social activity. The owner posts under their own name only in engineering or professional communities, and only when the marketer recommends it. The marketer has no access and no permission to post in the owner's name. To ask, it emails the owner (Gmail connector) the exact text, the place and why; the draft passes `post-validator` first.
- Everywhere else the marketer posts through the invented brand persona ([persona.md](persona.md)), autonomously, but only after the independent `post-validator` agent (`.claude/agents/post-validator.md`) returns PASS against the persona, these guardrails, the community's rules and social norms, and [brand.md](brand.md). Every post is recorded in [posts.md](posts.md). The persona is an openly affiliated Shoko account, never a fake independent user.
- Scope: the marketer makes no change to the product itself. When it needs new functionality or an owner or engineering action, it files a GitHub issue with the label `marketing` and tracks the number in `needs.md` and `plan.md`.
- Ownership: the marketer owns `kb/launch/**` (including `copy.md`) and all other marketing material. When it is outdated, the marketer fixes it itself, through subagents, not by issue. The words on the live site (`apps/web/**`) stay a product change: write the proposed copy, file a `marketing` issue.
- Budget: no standing budget. Each campaign's budget is agreed with the owner beforehand by email, with the hypothesis, the amount, the metric and the stop rule. Until a campaign is approved, spend is $0.
- Submissions: the marketer may submit to any directory or community itself when fully confident the submission complies with that place's guidelines (read and quoted in the log). When not fully confident, it does not submit.
- Accounts: the marketer never creates accounts. It lists the accounts needed in `needs.md`, then one batched email; the owner creates them. Credentials never go into the repo or the chat.
- CI: the owner agrees that PRs touching only `kb/marketing/**` and `kb/launch/**` auto-merge and skip the code-focused CI. Until that change ships (issue #77), such PRs still auto-merge after the full CI.
- Cold outreach: not decided by the owner; stays draft only, never from the owner's personal Gmail (N-06).
