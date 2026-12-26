import type { MetadataRoute } from "next";
import { origin } from "@root/lib/metadata";
import { source } from "@root/lib/source";

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${origin}/` }, ...source.getPages().map(({ url }) => ({ url: origin + url }))];
}

export const dynamic = "force-static";
