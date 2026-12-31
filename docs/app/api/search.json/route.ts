import { source } from "@root/lib/source";
import { createFromSource } from "fumadocs-core/search/server";

export const dynamic = "force-static";
export const { staticGET: GET } = createFromSource(source, {
  // The dialog ranks by relevance. Field sorting duplicates text in the static index.
  sort: { enabled: false },
});
