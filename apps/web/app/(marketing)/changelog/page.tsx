import { pageMetadata } from "../_lib/metadata";
import { changelog } from "../_lib/changelog";

export const metadata = pageMetadata({
  title: "Changelog",
  description: "What changed in Shoko, newest first.",
  path: "/changelog",
});

export default function ChangelogPage() {
  return (
    <div className="mx-auto max-w-page px-6 py-12 md:py-16">
      <h1 className="mb-12 text-3xl font-semibold tracking-tight">Changelog</h1>
      <div className="max-w-text">
        {changelog.map((e) => (
          <article
            key={`${e.date} ${e.title}`}
            className="border-t border-rule py-8 md:grid md:grid-cols-[9rem_1fr]"
          >
            <time dateTime={e.date} className="mb-3 block font-mono text-sm text-muted md:mb-0">
              {e.date}
            </time>
            <div>
              <h2 className="mb-3 text-xl font-semibold">{e.title}</h2>
              <div className="space-y-3">
                {e.body.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
