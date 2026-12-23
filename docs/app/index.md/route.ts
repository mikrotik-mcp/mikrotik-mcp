import { installCommands } from "@root/lib/install-commands";
import { origin } from "@root/lib/metadata";
import { version } from "../../../package.json";

export const dynamic = "force-static";

export function GET() {
  return new Response(
    `# MikroTik MCP Server for RouterOS

MikroTik MCP v${version} connects AI assistants to MikroTik routers through the Model Context Protocol. Inspect interfaces, diagnose network problems and preview configuration changes.

## Install the plugin

[Choose your client and copy the install commands](${origin}/docs/guides/getting-started.md#install-the-plugin) for ${Object.keys(installCommands).join(", ")}. The plugin uses Bun to start the server and dashboard.

## Install the CLI with Bun

\`\`\`sh
bun add -g @usex/mikrotik-mcp
mikrotik-mcp --version
\`\`\`

[Connect a router](${origin}/docs/guides/getting-started.md), then [choose a manual configuration for your client](${origin}/docs/guides/connecting-clients.md#local-stdio-template).

## Example: How busy is ether1?

The read-only [monitor_interface_traffic tool](${origin}/docs/reference/interfaces.md#monitor_interface_traffic) takes one sample over SSH. The following MCP tools/call parameters select ether1.

\`\`\`json
{"name":"monitor_interface_traffic","arguments":{"interfaces":["ether1"]}}
\`\`\`

A sample receive rate of 82.4 Mb/s describes one moment. Compare several samples to identify spikes.

## Documentation

- [Tool catalog and risk levels](${origin}/docs/reference.md)
- [Dashboard](${origin}/docs/dashboard.md)
- [Documentation index](${origin}/llms.txt)
`,
    {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        Link: `<${origin}/>; rel="canonical"`,
      },
    },
  );
}
