/** Newest first. Never rewrite an old entry; add a new one. */
export const changelog: { date: string; title: string; body: string[] }[] = [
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
