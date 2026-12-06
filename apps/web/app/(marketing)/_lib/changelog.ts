/** Newest first. Never rewrite an old entry; add a new one. */
export const changelog: { date: string; title: string; body: string[] }[] = [
  {
    date: "2026-12-06",
    title: "Paid plans can be bought again, with an updates limit",
    body: [
      "The paid plan is on sale again in Settings, Billing. It now has an updates limit: each billing period an organization may update up to the larger of 1 GB and the most text it stored in that period, at no extra charge. A first import does not count.",
      "Past the limit, changed documents keep their indexed version, searchable, and go in by themselves after the period resets; moved, renamed or re-added text is not searchable until then. Billing shows the updates used this period, the limit and the day it resets.",
    ],
  },
  {
    date: "2026-11-27",
    title: "See and remove the Google accounts that sign in",
    body: [
      "Settings now lists every way into your account: whether it has a password, and each Google account that opens it, with the name Google gave us and when it was added and last used. You can remove a Google account there; it then no longer opens your account, and every other browser is signed out.",
      "When a Google account signs in to your account for the first time, it is added next to what you have, nothing is removed, and we email you. Removing one asks for your password, or for a fresh sign-in with another of your Google accounts.",
    ],
  },
  {
    date: "2026-11-26",
    title: "Sign in with Google",
    body: [
      "Create an account or sign in with Continue with Google: no password to choose and no verification email to wait for. It works for Gmail addresses and Google Workspace accounts. Shoko asks Google only for your name, email address and picture, and keeps no Google token.",
      "If you already have an account with the same address, Google opens that account. An account made through Google can add a password later: Settings emails a link to choose one.",
    ],
  },
  {
    date: "2026-11-22",
    title: "stillshoko.com and mcp.stillshoko.com",
    body: [
      "Shoko now answers at https://stillshoko.com, and the MCP endpoint is https://mcp.stillshoko.com/mcp. The earlier run.app addresses redirect there.",
      "The terms, privacy policy and data-processing summary now name the operator, Noor River Ventures LLC, its postal address and the governing law.",
    ],
  },
  {
    date: "2026-11-22",
    title: "Public site, documentation and legal drafts",
    body: [
      "This site is up: the home page, pricing, documentation for people, and a plain markdown setup page for agents at /connect.md.",
      "Paid plans cannot be purchased yet. Everyone is on the free plan, and the prices shown are the ones that will apply when checkout opens.",
      "The terms, privacy policy and data-processing summary are drafts and have not been reviewed by a lawyer.",
    ],
  },
];
