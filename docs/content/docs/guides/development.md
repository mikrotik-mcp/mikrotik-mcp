---
title: "Development and contributions"
description: "Source references for contributors and release installation options for operators."
---

For a working server, install the [official package](/docs/guides/getting-started) or use the [published Docker image](/docs/guides/docker). Releases include the CLI, dashboard, tool schemas and prompts.

## How the project fits together

The Bun server registers RouterOS tools in a central catalog. That catalog supplies the public tool reference and the schemas used by MCP clients. Dashboard actions and model tool calls share the same router access controls. The [architecture guide](/docs/guides/architecture) describes each boundary.

## Contributing

The [contributor guide](https://github.com/mikrotik-mcp/mikrotik-mcp/blob/master/CONTRIBUTING.md) covers the development environment, tests and conventions for adding a tool.
