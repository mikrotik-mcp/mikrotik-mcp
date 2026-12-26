import type { MetadataRoute } from "next";
import { origin } from "@root/lib/metadata";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${origin}/sitemap.xml`,
  };
}

export const dynamic = "force-static";
