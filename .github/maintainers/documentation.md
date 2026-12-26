# Developing and deploying the documentation website

A Bun/Next.js/Fumadocs site with operational guides, all dashboard pages and a generated tool, configuration and prompt reference.

## Develop

From the repository root, install dependencies with `bun install --frozen-lockfile`, then:

```sh
cd docs
bun install --frozen-lockfile
bun run dev
```

Open `http://localhost:4000`. The documentation preview does not start an MCP server or change router settings.

## Validate and build

From the repository root, `bun run gen` regenerates release schemas and the website references. Then, inside `docs/`:

```sh
bun run check:docs --complete
bun run types:check
bun run build
bun run start --port 4000
```

The checker covers all dashboard views, tool names, prompt names, configuration blocks, Markdown links/anchors and screenshot capture records. CI runs these checks and a production build.

## Deploy

Every push to `master` builds the site and uploads it to the existing Cloudflare Pages project `mikrotik-mcp`. The [Pages workflow](../workflows/pages.yml) also accepts manual runs on `master`. GitHub Actions uses the standard Linux runner. Only the upload step receives the `CLOUDFLARE_API_TOKEN` secret from the branch-restricted `cloudflare-pages` environment. To rotate it, grant Pages Edit on the hosting account only.

Run `bun run build:pages` inside `docs/` to reproduce the upload directory `out/`. The build exports the search index and Markdown files, then checks the sitemap and AllMCPs verification markup. Keep the homepage verification tag and the linked badge together. The public origin is `https://mikrotik-mcp.usestrict.dev`. Cloudflare redirects the default Pages hostname there, so check the custom domain after deployment.

For self-hosting, use the regular build and start commands above. Set `SITE_URL` to the public origin for canonical links and the sitemap.

## Content and screenshots

- `content/docs/guides/`: setup, operations and contributor guides.
- `content/docs/dashboard/`: every dashboard page, including controls and limitations.
- `content/docs/reference/`, `guides/config-schema.md`, `guides/prompt-catalog.md`: generated contracts; edit source instead.
- `content/docs/archive/`: historical plans and reports, explicitly not current feature promises.
- `coverage.json`: page-level source review evidence.
- `migration-map.json`: destinations and original hashes for the retired documentation.
- `public/screenshots/`, `screenshot-capture.json`: full-page previews and dimensions.

Before saving a new screenshot, apply `scripts/screenshot-privacy.js` to the capture-only DOM with the current snapshot/backup names and AAA/OpenVPN usernames. It masks IPs, those names and matching fields without changing stored data. Capture the full page, inspect the resulting pixels, and update the capture record. Never commit unmasked originals or the private-name input files. The focused regression test is `tests/documentation-screenshot-privacy.spec.ts` at the repository root.

OCR is a supplementary privacy check, not proof that every private string is hidden. Keep descriptions and privacy inputs current when screens change.
