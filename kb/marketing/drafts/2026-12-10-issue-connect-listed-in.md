Filed by: marketer, https://github.com/krmrn42/shoko/blob/main/kb/marketing/plan.md (daily run 2026-12-10, M-005 prerequisite)

## Why

Shoko is listed in the official MCP Registry (`com.stillshoko/shoko`, active, 0.1.1 since 2026-12-10) and on Glama (ownership verified by the owner, #449). No page on the site says so: a search for "glama", "registry.modelcontextprotocol" and "com.stillshoko" under `apps/web` finds nothing on `main` at `0e174ab`.

1. A person installing from a registry can check that the name and endpoint they use are ours. That happens on `/connect`.
2. punkpeye/awesome-remote-mcp-servers (CONTRIBUTING.md, read 2026-12-10): "We only merge PRs that show your website links back to your Glama connector listing." Our entry there (M-005; `kb/launch/listings.md`, row 5 and "Check 2026-12-10") cannot merge without this link.

The HTML page `/connect` is `apps/web/app/(marketing)/connect/page.tsx`; `apps/web/content/pages/connect.md` is only the agent text at `/connect.md` (`_lib/content.ts:205`). So the link has to be in `page.tsx`.

## Proposal

**1. `apps/web/app/(marketing)/connect/page.tsx`**: a new paragraph after the "Or set it up by hand" `<ul>` (after line 58), not near the prompt (lines 36-46 are the prerequisite note for the main path):

```tsx
<p className="mt-6 max-w-text text-sm">
  Installing from a registry? The name is <code>com.stillshoko/shoko</code> in the official MCP
  Registry (
  <a href="https://registry.modelcontextprotocol.io/v0/servers?search=com.stillshoko/shoko" className="underline">
    entry as JSON
  </a>
  ). Shoko is also on{" "}
  <a href="https://glama.ai/mcp/connectors/com.stillshoko/shoko" className="underline">
    Glama
  </a>
  .
</p>
```

Rendered: "Installing from a registry? The name is `com.stillshoko/shoko` in the official MCP Registry (entry as JSON). Shoko is also on Glama."

The registry has no human-readable entry page we know of, so the link says what it opens. If the implementer finds a working single-entry URL (for example `/v0.1/servers/com.stillshoko%2Fshoko/versions/latest`), it may replace the search URL; keep the label honest. No `rel="nofollow"` on the Glama link: the list's reviewer checks that the link exists.

**2. `apps/web/content/pages/connect.md`**: a bullet after line 15 ("What you are connecting to"), and line 8 "Last updated" set to the merge date:

```
- Official MCP Registry name: `com.stillshoko/shoko`. Entry: `https://registry.modelcontextprotocol.io/v0/servers?search=com.stillshoko/shoko`
```

No Glama line in the agent text: an agent cannot act on it.

## Claims

| Claim | Source |
|---|---|
| Registry name `com.stillshoko/shoko` | `server.json` (`name`); `kb/launch/copy.md:112` |
| The search URL returns the entry | Registry API read 2026-12-10: 0.1.0 and 0.1.1, both active (`kb/launch/listings.md`, "Check 2026-12-10") |
| Shoko is on Glama at that URL | `kb/launch/listings.md` (Glama rows, 2026-12-08 and 2026-12-10); #449 |

No version, score, health or install count: they change. No "partner", "verified" or "endorsed".

## Done when

- `/connect` server-rendered HTML holds the paragraph with both links as `<a href>`, below the client list; `/connect.md` holds the bullet.
- Both URLs answer 200 on the PR's day and the registry search returns `com.stillshoko/shoko`; the PR body shows it (`marketing-links` checks only internal links).
- Nothing else changes: no other page, title, description, sitemap entry, `llms.txt` or `server.json`.

## Not in this issue

- The punkpeye pull request itself (the marketer's, after this is live).
- Any registry or Glama change (#76, #449), any footer or home-page link.
