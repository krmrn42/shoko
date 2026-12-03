import Link from "next/link";
import { notFound } from "next/navigation";
import { Prose, buttonClass } from "@shoko/ui";
import { getGuide, renderMarkdown, splitCallToAction } from "../_lib/content";

/**
 * A guide (problem page) from its content file. Its "Start free" line becomes the page's one
 * primary button; everything else is long-form text.
 */
export function Guide({ slug }: { slug: string }) {
  const guide = getGuide(slug);
  if (!guide) notFound();
  const parts = splitCallToAction(guide.markdown);
  return (
    <div className="mx-auto max-w-page px-6 py-12 md:py-16">
      {parts ? (
        <>
          <Prose html={renderMarkdown(parts.before)} />
          <div className="mb-8">
            <Link href="/sign-up" className={buttonClass("primary")}>
              Start free
            </Link>
          </div>
          {parts.after ? <Prose html={renderMarkdown(parts.after)} /> : null}
        </>
      ) : (
        <Prose html={renderMarkdown(guide.markdown)} />
      )}
    </div>
  );
}
