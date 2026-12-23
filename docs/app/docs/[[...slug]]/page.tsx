import { source } from "@root/lib/source";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/notebook/page";
import { notFound } from "next/navigation";
import { getMDXComponents } from "@root/mdx-components";
import type { Metadata } from "next";
import { githubUrl } from "../../layout.config";
import { Logo } from "../../logo";
import Link from "next/link";
import { siteMetadata } from "@root/lib/metadata";

export default async function Page(props: { params: Promise<{ slug?: string[] }> }) {
  const params = await props.params;
  const page = source.getPage(params.slug);

  if (!page) {
    notFound();
  }

  const MDX = page.data.body;
  const directory =
    params.slug?.length === 1
      ? source
          .getPages()
          .filter((entry) => entry.slugs.length === 2 && entry.slugs[0] === params.slug?.[0])
      : [];

  const markdownUrl = `${page.url}.md`;
  const section = params.slug?.[0];
  const category =
    section === "reference"
      ? "Tool reference"
      : section === "dashboard"
        ? "Dashboard"
        : section === "archive"
          ? "Design archive"
          : section === "guides"
            ? "Guides"
            : "Get Started";

  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      breadcrumb={{ enabled: false }}
      tableOfContent={{ enabled: false }}
      tableOfContentPopover={{ enabled: page.data.toc.length > 3 }}
    >
      <header className="article-header">
        <p className="category">{category}</p>
        <div className="article-heading">
          <DocsTitle>{page.data.title}</DocsTitle>
          <div className="page-actions">
            <MarkdownCopyButton markdownUrl={markdownUrl}>Copy page</MarkdownCopyButton>
            <ViewOptionsPopover
              aria-label="Page options"
              markdownUrl={markdownUrl}
              githubUrl={`${githubUrl}/blob/master/docs/content/docs/${page.path}`}
            >
              <span className="sr-only">Page options</span>
            </ViewOptionsPopover>
          </div>
        </div>
        <DocsDescription>{page.data.description}</DocsDescription>
      </header>
      {!section && (
        <div className="welcome-art" aria-hidden="true">
          <Logo size={160} />
        </div>
      )}
      <DocsBody className="article-content">
        <MDX components={getMDXComponents()} />
      </DocsBody>
      {directory.length > 0 && (
        <nav className="docs-directory" aria-label={`${page.data.title} pages`}>
          {directory.map((entry) => (
            <Link className="directory-card" key={entry.url} href={entry.url}>
              <div>
                <strong>{entry.data.title}</strong>
                <p>{entry.data.description}</p>
              </div>
              <span aria-hidden="true">↗</span>
            </Link>
          ))}
        </nav>
      )}
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: { params: Promise<{ slug?: string[] }> }) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const image = `/docs-og/${[...page.slugs, "image.png"].join("/")}`;
  return {
    alternates: { canonical: page.url, types: { "text/markdown": `${page.url}.md` } },
    title: page.data.title,
    description: page.data.description,
    openGraph: {
      ...siteMetadata.openGraph,
      url: page.url,
      type: "article",
      images: [{ url: image, alt: page.data.title }],
      title: page.data.title,
      description: page.data.description,
    },
    twitter: {
      ...siteMetadata.twitter,
      images: [image],
      title: page.data.title,
      description: page.data.description,
    },
  } satisfies Metadata;
}
