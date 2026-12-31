import assert from "node:assert/strict";
import { readFileSync, readdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

// Cloudflare serves files directly, without the Next.js Markdown rewrites.
const out = "out";
for (const path of readdirSync(join(out, "markdown"), { recursive: true })) {
  if (path.endsWith(".md")) renameSync(join(out, "markdown", path), join(out, path));
}

const read = (file) => readFileSync(join(out, file), "utf8");
const urls = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)];
assert(urls.length > 1, "The documentation sitemap is empty");
for (const [, url] of urls) {
  const page = new URL(url).pathname.slice(1) || "index";
  for (const ext of ["html", "md"]) {
    assert(statSync(join(out, `${page}.${ext}`)).size > 0, `Empty page: ${page}`);
  }
}
const home = read("index.html");
const id = home.match(
  /name="allmcps-verification" content="allmcps-site-verification=mikrotik-mcp-bun:([^"]+)"/,
)?.[1];
assert(
  id && home.includes(`href="https://allmcps.com/mcp/mikrotik-mcp-bun?verify=${id}"`),
  "Missing AllMCPs verification",
);
assert(
  home.includes('src="https://allmcps.com/api/badge/mikrotik-mcp-bun'),
  "Missing AllMCPs badge",
);
const search = read("api/search.json");
assert(
  Buffer.byteLength(search) <= 25 * 1024 ** 2,
  "api/search.json exceeds the Cloudflare Pages 25 MiB limit",
);
assert(JSON.parse(search).type, "Missing search index");
