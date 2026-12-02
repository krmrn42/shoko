import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Prose } from "@shoko/ui";
import { allDocSlugs, getDoc, outline, renderMarkdown } from "../../_lib/content";
import { pageMetadata } from "../../_lib/metadata";

export const dynamicParams = false;

export function generateStaticParams() {
  return allDocSlugs.map((s) => ({ slug: s.split("/") }));
}

type Props = { params: Promise<{ slug: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const slug = (await params).slug.join("/");
  const doc = getDoc(slug);
  if (!doc) return {};
  return pageMetadata({
    title: doc.title,
    description: doc.description,
    path: `/docs/${slug}`,
    markdownPath: `/docs/${slug}.md`,
  });
}

export default async function DocPage({ params }: Props) {
  const slug = (await params).slug.join("/");
  const doc = getDoc(slug);
  if (!doc) notFound();
  const index = allDocSlugs.indexOf(slug);
  const prev = index > 0 ? getDoc(allDocSlugs[index - 1]!) : null;
  const next = index < allDocSlugs.length - 1 ? getDoc(allDocSlugs[index + 1]!) : null;
  const toc = outline(doc.markdown);

  return (
    <article className="lg:grid lg:grid-cols-[minmax(0,42rem)_12rem] lg:gap-12">
      <div>
        <Prose html={renderMarkdown(doc.markdown)} />
        <nav
          aria-label="Previous and next"
          className="mt-16 flex justify-between gap-6 border-t border-rule pt-6 text-sm"
        >
          {prev ? (
            <Link href={`/docs/${prev.slug}`} className="no-underline hover:underline">
              <span className="block font-mono text-xs text-muted">Previous</span>
              {prev.title}
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link href={`/docs/${next.slug}`} className="text-right no-underline hover:underline">
              <span className="block font-mono text-xs text-muted">Next</span>
              {next.title}
            </Link>
          ) : null}
        </nav>
      </div>
      <aside className="hidden text-sm lg:block">
        <div className="sticky top-8 space-y-6">
          {toc.length > 1 ? (
            <nav aria-label="On this page">
              <h2 className="mb-2 font-mono text-xs tracking-wider text-muted uppercase">
                On this page
              </h2>
              <ul className="space-y-1.5">
                {toc.map((t) => (
                  <li key={t.id}>
                    <a href={`#${t.id}`} className="hover:underline">
                      {t.title}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          <p>
            <a href={`/docs/${slug}.md`} className="font-mono text-xs underline">
              View as markdown
            </a>
          </p>
        </div>
      </aside>
    </article>
  );
}
