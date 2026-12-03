import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Notice, Prose } from "@shoko/ui";
import { getPage, pageSlugs, renderMarkdown } from "../../_lib/content";
import { pageMetadata } from "../../_lib/metadata";
import { legalIsDraft } from "../../_lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return pageSlugs.map((slug) => ({ slug }));
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = getPage(slug);
  if (!page) return {};
  return pageMetadata({
    title: page.title,
    description: page.description,
    path: `/${slug}`,
    markdownPath: `/${slug}.md`,
  });
}

export default async function LegalPage({ params }: Props) {
  const { slug } = await params;
  const page = getPage(slug);
  if (!page) notFound();
  const legal = slug === "terms" || slug === "privacy" || slug === "data-processing";
  return (
    <div className="mx-auto max-w-page px-6 py-12 md:py-16">
      {legal && legalIsDraft() ? (
        <Notice className="mb-10 max-w-text" title="Draft">
          This page has not been reviewed by a lawyer, and the legal entity details are not filled
          in yet. Do not rely on it as final.
        </Notice>
      ) : null}
      <Prose html={renderMarkdown(page.markdown)} />
    </div>
  );
}
