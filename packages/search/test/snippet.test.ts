/**
 * The excerpt a `search` hit shows (issue #489): the lines of the chunk that say why it
 * matched, and on a long line the part that holds the query's words.
 */
import { describe, expect, it } from "vitest";
import { clipLine, pickSnippet } from "../src/index";

const MAX = 200; // what `search` passes

/** A line of `n` characters of filler words that hold no query term. */
const filler = (n: number) => "lorem ipsum dolor ".repeat(Math.ceil(n / 18)).slice(0, n);

const texts = (content: string, query: string, start = 1) =>
  pickSnippet(content, start, query, MAX).map((l) => l.text);

/** `kb/decisions.md:55` at 0e174ab, its first 640 characters (the line has 5,354). */
const D10 =
  "**D10. Auth: Better Auth, self-hosted,** with its organization plugin (owner, admin, member, invitations), its OAuth provider for MCP clients (both dynamic client registration and Client ID Metadata Documents), and API keys (`shk_` prefix) for headless agents. **Nobody owns an OAuth client** (issue #146): a registration is handled as anonymous even when it carries a session, and Better Auth's client-management endpoints (`/oauth2/create-client`, `update-client`, `delete-client`, `get-client(s)`, `client/rotate-secret`, `client/rotate-keys`) are switched off (`DISABLED_PATHS`), because a registrant who could manage a client could re-point it after someone else allowed it (auth sweep #108, M1)";

/** `apps/web/content/docs/sync-and-limits.md` lines 1-23 at 0e174ab: the chunk of #489's second case. */
const SYNC_AND_LIMITS = [
  "---",
  "title: Sync and limits",
  "description: How often libraries sync, what is skipped, what happens at the free limit, and how deletion works.",
  "---",
  "",
  "# Sync and limits",
  "",
  "Shoko keeps a copy of the text from your sources and searches that copy. The copy lags the source by up to the sync interval.",
  "",
  "## Frequency",
  "",
  "Each library syncs on a schedule you choose:",
  "",
  "| Frequency       | Syncs           | Price per GB per month |",
  "| --------------- | --------------- | ---------------------- |",
  "| Daily           | Once a day      | ${{rateDaily}}         |",
  "| Hourly          | Every hour      | ${{rateHourly}}        |",
  "| Every 5 minutes | Every 5 minutes | ${{rateLive}}          |",
  "",
  "The free plan syncs daily. Hourly and every 5 minutes need a paid plan; without one, a library syncs daily whatever its setting says. Owners and admins can also start a sync from the library's page with **Sync now**: once an hour per library on the free plan, every 5 minutes on a paid plan. The page shows when the next one is possible. Replacing a token starts a sync too, unless a manual sync ran within that time; then the next scheduled sync uses the new token.",
  "",
  "The first sync starts as soon as you add a library. The library is searchable while it runs, and agents see a note that results may be incomplete until it finishes. Large libraries sync in slices, so the first sync can take a while.",
  "",
].join("\n");

describe("where a long line's excerpt is placed", () => {
  it("shows query terms that are only past the first 200 characters", () => {
    const line = `${filler(450)} the graceful shutdown hook ${filler(400)}`;
    const [text] = texts(line, "graceful shutdown");
    expect(text).toContain("graceful shutdown");
    expect(text!.startsWith("…")).toBe(true);
    expect(text!.endsWith("…")).toBe(true);
    expect(text!.length).toBe(MAX + 2);
  });

  it("shows the D10 sentence for #489's query, not the line's first 200 characters", () => {
    const [text] = texts(D10, "decision: nobody owns an OAuth client", 55);
    expect(text).toContain("Nobody owns an OAuth client");
  });

  it("shows a term in the last 200 characters, ending at the line's end", () => {
    const line = `${filler(1700)} retention window`;
    const [text] = texts(line, "retention");
    expect(text).toContain("retention window");
    expect(text).toBe(`…${line.slice(-MAX)}`);
  });

  it("shows the first place a term occurs when no place holds more of the query", () => {
    const line = `${filler(300)} token one ${filler(300)} token two ${filler(300)}`;
    const [text] = texts(line, "token");
    expect(text).toContain("token one");
    expect(text).not.toContain("token two");
  });

  it("prefers the place that holds more distinct terms over an earlier one", () => {
    const line = `${filler(300)} token alone ${filler(300)} token rotation policy ${filler(300)}`;
    const [text] = texts(line, "token rotation policy");
    expect(text).toContain("token rotation policy");
    expect(text).not.toContain("token alone");
  });

  it("places each line of the excerpt, not only the chosen one", () => {
    const content = [
      "Rotation policy",
      `${filler(500)} rotation happens weekly ${filler(100)}`,
    ].join("\n");
    const [first, second] = texts(content, "rotation policy");
    expect(first).toBe("Rotation policy");
    expect(second).toContain("rotation happens weekly");
  });

  it("starts at character 0 when the line holds no query term (a semantic hit)", () => {
    const line = filler(900);
    expect(texts(line, "graceful shutdown")).toEqual([clipLine(line, MAX)]);
    expect(texts(line, "graceful shutdown")[0]!.startsWith("lorem")).toBe(true);
  });

  it("property: the excerpt is clipLine's window at the first term that shows the most terms", () => {
    // Brute force over every place a term starts, against 500 seeded lines of 150-2,000
    // characters. No word of the vocabulary contains another, so a word cut at the excerpt's
    // edge never reads as a term.
    const vocab = ["alpha", "beta", "gamma", "delta", "lorem", "ipsum", "dolor", "sit", "amet"];
    const terms = new Set(["alpha", "beta", "gamma", "delta"]);
    let seed = 489;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    for (let c = 0; c < 500; c++) {
      const words: string[] = [];
      const length = 150 + rand(1850);
      // Mostly filler, so that terms are sparse and windows differ.
      while (words.join(" ").length < length)
        words.push(vocab[rand(10) < 8 ? 4 + rand(5) : rand(4)]!);
      const line = words.join(" ");
      const at = [...line.matchAll(/\p{L}+/gu)]
        .filter((m) => terms.has(m[0]))
        .map((m) => ({ start: m.index, end: m.index + m[0].length, term: m[0] }));
      let column = 0;
      let most = 0;
      for (const a of at) {
        const from = Math.max(0, Math.min(a.start - MAX / 4, line.length - MAX));
        const shown = new Set(
          at.filter((b) => b.start >= from && b.end <= from + MAX).map((b) => b.term),
        ).size;
        if (shown > most) [most, column] = [shown, a.start];
      }
      if (line.length <= MAX || at.length === 0) column = 0;
      expect(texts(line, "the alpha, beta, gamma and delta")).toEqual([
        clipLine(line, MAX, column),
      ]);
    }
  });

  it("leaves lines of 200 characters or fewer whole", () => {
    const content = ["short line", `${filler(190)} graceful`, filler(200)].join("\n");
    expect(texts(content, "graceful")).toEqual([
      "short line",
      `${filler(190)} graceful`,
      filler(200),
    ]);
  });
});

describe("which line the excerpt is built around", () => {
  it("chooses the body line over front matter for #489's second query", () => {
    const snippet = pickSnippet(
      SYNC_AND_LIMITS,
      1,
      "How big is the free plan, and how often does it sync?",
      MAX,
    );
    expect(snippet.map((l) => l.line)).toContain(20);
    expect(snippet.find((l) => l.line === 20)!.text).toContain("The free plan syncs daily.");
  });

  it("ignores common words: one content word beats any number of stop words", () => {
    const content = ["it is what it is, and the end of it", "", "function unauthorized(c) {"].join(
      "\n",
    );
    const snippet = pickSnippet(content, 1, "is it the unauthorized one", MAX, 1);
    expect(snippet).toEqual([{ line: 3, text: "function unauthorized(c) {" }]);
  });

  it("matches whole words only, as keyword search does", () => {
    // "api" inside "rapid" and "apiary", "an" inside "standalone": none counts.
    const content = ["a rapid apiary, standalone", "", "an api key"].join("\n");
    const snippet = pickSnippet(content, 1, "an api", MAX);
    expect(snippet[0]).toEqual({ line: 3, text: "an api key" });
    const cased = pickSnippet(["nothing here", "", "The API key"].join("\n"), 1, "api", MAX, 1);
    expect(cased).toEqual([{ line: 3, text: "The API key" }]);
  });

  it("breaks a tie in distinct terms by the number of mentions", () => {
    const content = ["free plan", "", "the free plan is free, and every plan syncs"].join("\n");
    const snippet = pickSnippet(content, 1, "free plan", MAX, 1);
    expect(snippet).toEqual([{ line: 3, text: "the free plan is free, and every plan syncs" }]);
  });

  it("uses every word when the query is only common words", () => {
    const content = ["first line", "", "this is where it is"].join("\n");
    const snippet = pickSnippet(content, 1, "where is it", MAX, 1);
    expect(snippet).toEqual([{ line: 3, text: "this is where it is" }]);
  });

  it("starts at the first non-empty line when no line holds a query term", () => {
    const snippet = pickSnippet(["", "", "alpha", "beta"].join("\n"), 7, "gamma", MAX);
    expect(snippet).toEqual([
      { line: 9, text: "alpha" },
      { line: 10, text: "beta" },
    ]);
  });

  it("finds terms inside words when no line holds one as a word (text without spaces)", () => {
    // Japanese is written without spaces: a "word" is the whole run of letters.
    const content = ["概要", "", "東京の事務所は月曜日に閉まります。"].join("\n");
    const snippet = pickSnippet(content, 1, "東京 事務所", MAX, 1);
    expect(snippet).toEqual([{ line: 3, text: "東京の事務所は月曜日に閉まります。" }]);
    const long = `${"あ".repeat(400)}東京の事務所${"い".repeat(400)}`;
    expect(texts(long, "事務所")[0]).toContain("東京の事務所");
    // Whole words still win: "api" inside "rapid" does not count while a line has "api".
    expect(pickSnippet(["rapid", "", "an api"].join("\n"), 1, "api", MAX, 1)[0]!.line).toBe(3);
    // The fallback still drops stop words: "it" inside "limits" never chooses a line.
    expect(pickSnippet(["more", "", "limits"].join("\n"), 1, "it zebra", MAX, 1)[0]!.line).toBe(1);
  });
});
