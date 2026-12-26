import { origin } from "@root/lib/metadata";
import { source } from "@root/lib/source";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return source.generateParams().map(({ slug }) => ({
    slug: ["docs", ...slug].join("/").concat(".md").split("/"),
  }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await params;
  const page = source.getPage(slug.join("/").replace(/\.md$/, "").split("/").slice(1));
  if (!page) return new Response(null, { status: 404 });
  return new Response(await page.data.getText("raw"), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${origin}${page.url}>; rel="canonical"`,
    },
  });
}
