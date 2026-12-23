import { origin } from "@root/lib/metadata";
import { source } from "@root/lib/source";
import { version } from "../../../package.json";

export const dynamic = "force-static";

export function GET() {
  const groups = [
    [
      "Getting started",
      "",
      "guides/getting-started",
      "guides/connecting-clients",
      "guides/configuration",
      "guides/multi-device",
    ],
    [
      "Access and safety",
      "guides/security",
      "guides/access-scope-settings",
      "guides/safe-mode",
      "guides/config-snapshots",
    ],
    [
      "RouterOS tools and workflows",
      "reference",
      "reference/interfaces",
      "guides/prompt-catalog",
      "dashboard",
      "guides",
    ],
  ];
  const sections = groups.map(([title, ...paths]) => {
    const links = paths.map((path) => {
      const page = source.getPage(path ? path.split("/") : []);
      if (!page) throw new Error(`Missing guide in llms.txt: ${path}`);
      return `- [${page.data.title}](${origin}${page.url}.md): ${page.data.description}`;
    });
    return [`## ${title}`, "", ...links].join("\n");
  });
  return new Response(
    `# MikroTik MCP

> Open-source Model Context Protocol server for MikroTik RouterOS. Version ${version} runs on Bun and connects to routers over SSH.

This site publishes documentation. Router commands run through a separately installed MCP server. Every documentation URL also has a Markdown version at the same path with .md appended.

${sections.join("\n\n")}

## Optional

- [Project overview](${origin}/index.md): Installation and a read-only traffic example.
- [Sitemap](${origin}/sitemap.xml): All documentation URLs.
- [Source code](https://github.com/mikrotik-mcp/mikrotik-mcp): Implementation and release history.
`,
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}
