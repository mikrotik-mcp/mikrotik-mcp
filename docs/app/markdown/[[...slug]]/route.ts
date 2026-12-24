import { origin } from "@root/lib/metadata";
import { source } from "@root/lib/source";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return source.generateParams();
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const page = source.getPage((await params).slug);
  if (!page) return new Response(null, { status: 404 });
  return new Response(await page.data.getText("raw"), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${origin}${page.url}>; rel="canonical"`,
    },
  });
}
