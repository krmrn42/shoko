/**
 * The fake OAuth provider of the local stack (issue #30): `FakeOAuthProvider` from
 * @shoko/connectors/testing over HTTP, with three accounts whose documents the `fake`
 * connector indexes (the third has spaces whose names collide). `pnpm stack up` starts it and points web and the worker at it
 * (FAKE_OAUTH_URL, FAKE_OAUTH_CLIENT_ID, FAKE_OAUTH_CLIENT_SECRET). Its root page is the
 * provider's "authorized applications" page: revoke a grant or expire the access tokens
 * there. Development only: it has no authentication and listens on localhost.
 *
 *   PORT=3194 FAKE_OAUTH_URL=http://localhost:3194 FAKE_OAUTH_CLIENT_ID=shoko-stack \
 *   FAKE_OAUTH_CLIENT_SECRET=... FAKE_OAUTH_REDIRECT_URI=http://localhost:3100/api/connections/fake/callback \
 *   pnpm --filter @shoko/mcp exec tsx scripts/fake-oauth.ts
 */
import { createServer } from "node:http";
import { FakeOAuthProvider, type FakeAccount } from "@shoko/connectors/testing";

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const port = Number(process.env.PORT ?? 3194);
const issuer = process.env.FAKE_OAUTH_URL ?? `http://localhost:${port}`;

const page = (id: string, title: string, content: string) => ({
  id,
  path: `${id}.md`,
  title,
  content: `# ${title}\n\n${content}\n`,
});

/** `kestrel` occurs only in these documents, so a search proves the connection was read. */
const FAKE_ACCOUNTS: FakeAccount[] = [
  {
    id: "acct-northwind",
    name: "Northwind",
    login: "dana@northwind.test",
    spaces: [
      {
        id: "sp-engineering",
        name: "Engineering",
        documents: [
          page(
            "deploys",
            "How we deploy",
            "Project kestrel ships on Tuesdays. Roll back with the kestrel runbook.",
          ),
          page("oncall", "On-call", "The kestrel pager rotates weekly; hand over on Mondays."),
          page("style", "Code style", "Small pull requests. Tests first. No force pushes."),
        ],
      },
      {
        id: "sp-operations",
        name: "Operations",
        documents: [page("vendors", "Vendors", "The kestrel contract renews in March.")],
      },
    ],
  },
  {
    id: "acct-southwind",
    name: "Southwind",
    login: "dana@southwind.test",
    spaces: [
      {
        id: "sp-notes",
        name: "Notes",
        documents: [page("ideas", "Ideas", "A second workspace, for a second connection.")],
      },
    ],
  },
  {
    // Names that collide (issues #52, #29): spaces with one name (told apart by their folder,
    // or only by their ids) and two long names that differ only at the end. Every row of
    // its picker must be addable, under its own name. Eight spaces, so the picker filters.
    id: "acct-westwind",
    name: "Westwind Trading Company International Holdings",
    login: "dana@westwind.test",
    spaces: [
      // Told apart by their folder, which the provider reports.
      {
        id: "sp-notes-1",
        name: "Meeting notes",
        parent: "Engineering",
        documents: [page("mon", "Monday", "Standup.")],
      },
      {
        id: "3f6c0d5e-8a53-4c1b-9d0e-5b7a1c2d3e4f",
        name: "Meeting notes",
        parent: "Sales",
        documents: [page("tue", "Tuesday", "Planning.")],
      },
      { id: "sp-handbook", name: "Handbook", documents: [page("hb", "Handbook", "Welcome.")] },
      { id: "sp-runbooks", name: "Runbooks", documents: [page("rb", "Runbooks", "Restart it.")] },
      // The same name with nothing to tell them apart but their ids.
      { id: "sp-road-1", name: "Roadmap", documents: [page("r1", "Roadmap", "This year.")] },
      {
        id: "9b2e7c41-5d1f-4a8e-b3c6-0f4d2a6e8c1b",
        name: "Roadmap",
        documents: [page("r2", "Roadmap", "Next year.")],
      },
      ...["A", "B"].map((volume) => ({
        id: `sp-volume-${volume.toLowerCase()}`,
        name: `Platform engineering handbook and operating procedures for the whole company, edition twenty twenty six, volume ${volume}`,
        documents: [page(`volume-${volume.toLowerCase()}`, `Volume ${volume}`, "Procedures.")],
      })),
    ],
  },
];

const provider = new FakeOAuthProvider({
  issuer,
  clients: [
    {
      id: required("FAKE_OAUTH_CLIENT_ID"),
      secret: required("FAKE_OAUTH_CLIENT_SECRET"),
      redirectUris: [required("FAKE_OAUTH_REDIRECT_URI")],
    },
  ],
  accounts: FAKE_ACCOUNTS,
});

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(name, value);
    }
    const method = req.method ?? "GET";
    const request = new Request(new URL(req.url ?? "/", issuer), {
      method,
      headers,
      ...(method === "GET" || method === "HEAD" ? {} : { body: Buffer.concat(chunks) }),
    });
    provider
      .handle(request)
      .then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      })
      .catch((error: unknown) => {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: (error as Error).message }));
      });
  });
}).listen(port, process.env.HOST ?? "127.0.0.1", () => {
  console.log(JSON.stringify({ message: "fake oauth provider listening", port, issuer }));
});
