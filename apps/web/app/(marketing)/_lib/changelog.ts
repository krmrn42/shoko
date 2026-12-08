/** Newest first. Never rewrite an old entry; add a new one. */
export const changelog: { date: string; title: string; body: string[] }[] = [
  {
    date: "2026-12-03",
    title: "Which clients can register themselves",
    body: [
      "An MCP client that registers itself with Shoko must now return to a program on your computer, to an app on your device, or to the sign-in page of Cursor, Claude, ChatGPT or VS Code. Shoko refuses any other return address, such as a website of the client's choosing, with invalid_redirect_uri and stores nothing. Clients identified by a Client ID Metadata Document are not affected.",
      "Any other MCP client connects with an API key instead. /docs/connect/other lists which clients can sign in by themselves.",
    ],
  },
  {
    date: "2026-12-02",
    title: "Allow covers only the return address you were shown",
    body: [
      "When you allow an AI agent to connect, Shoko now remembers the return address the consent page showed you. If the same agent later asks to return to a different address, the page is shown again and names that address. For a program on your own computer the port does not count, so a new port alone does not bring the page back.",
      "The consent page now shows the full return address.",
      "An authorization error for an AI agent you have not approved now ends on a Shoko error page, never at the agent's return address.",
    ],
  },
  {
    date: "2026-12-02",
    title: "A new look: ink on paper",
    body: [
      "Every screen now looks like ink on paper: near-black text on off-white, faint rules between parts, and no accent colour of our own. Fields, buttons and checkboxes keep a clear border. Dark mode is the same, reversed.",
    ],
  },
  {
    date: "2026-11-28",
    title: "Several organizations: you choose each time",
    body: [
      "If you allowed the same AI agent in two or more of your organizations, connecting it again always shows the consent page with the choice of organization, so it never connects to one you did not mean. An agent allowed in only one of your organizations reconnects to it as before.",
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
    date: "2026-11-23",
    title: "Add GitHub repositories through the Shoko GitHub App",
    body: [
      "GitHub repositories are now added only through the Shoko GitHub App, public ones included. You choose on GitHub which repositories the app may read, then tick them in Shoko, grouped by GitHub account. Each becomes a library.",
      "The app can read contents and metadata only, with no write access. There is no token to paste and no adding by URL.",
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
