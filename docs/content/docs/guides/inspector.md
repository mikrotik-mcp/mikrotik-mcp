---
title: "MCP Inspector"
description: "Practical setup, operations and limits for MCP Inspector."
---

The [MCP Inspector](https://github.com/modelcontextprotocol/inspector) is the
official visual + CLI tool for testing and debugging MCP servers. It's the
fastest way to poke at this server's tool catalog and prompt library without wiring up a
full AI client. Nothing to install — it runs via `bunx` (or `npx`).

## Quick start (UI)

```bash
# Start the official Inspector against the installed MCP CLI:
bunx @modelcontextprotocol/inspector mikrotik-mcp serve --config /absolute/path/devices.json
```

This launches:

- the **Inspector UI** at <http://localhost:6274> (auto-opens, token pre-filled), and
- a local **proxy** on port `6277`.

In the UI: click **Connect**, then open **Tools → List Tools** to browse the
catalog, pick one (e.g. `list_interfaces`), fill its arguments, and **Run**.
**Prompts → List Prompts** shows the installed workflows. Set the **Logging level**
to see the per-call `[device] Executing …` messages this server emits.

> The proxy mints a session **auth token** at startup and the browser opens with
> it pre-filled. To pin it: set `MCP_PROXY_AUTH_TOKEN` to a private random value before launching the Inspector.
> Override ports with `CLIENT_PORT` / `SERVER_PORT`. Avoid `DANGEROUSLY_OMIT_AUTH=true`.

## Passing connection details

Pass the absolute path to the configuration used by your installed MCP server.
Use an account with the permissions required for your checks. The account and
SSH key path are read from that file. [Configure router access](/docs/guides/configuration)

## CLI mode (scriptable / CI)

`--cli` runs a single request and prints JSON — great for smoke tests:

```bash
# List every tool
bunx @modelcontextprotocol/inspector --cli mikrotik-mcp serve --config /absolute/path/devices.json --method tools/list

# List prompts
bunx @modelcontextprotocol/inspector --cli mikrotik-mcp serve --config /absolute/path/devices.json --method prompts/list

# Call a tool (connection-free — lists configured devices)
bunx @modelcontextprotocol/inspector --cli mikrotik-mcp serve --config /absolute/path/devices.json \
  --method tools/call --tool-name list_mikrotik_devices

# Call a tool that hits the device (uses the device credentials in the selected config)
bunx @modelcontextprotocol/inspector --cli mikrotik-mcp serve --config /absolute/path/devices.json \
  --method tools/call --tool-name list_interfaces --tool-arg type_filter=ether
```

## Multiple devices

When [several devices](/docs/guides/multi-device) are configured, every tool exposes a
`device` argument. Target one from the CLI with `--tool-arg device=<name>`:

```bash
bunx @modelcontextprotocol/inspector --cli mikrotik-mcp serve --config /absolute/path/devices.json \
  --method tools/call --tool-name get_system_identity --tool-arg device=site-b
```

In the UI the `device` field appears as a dropdown of your configured names.

## Inspecting the HTTP transport

Run the server over HTTP, then point the Inspector at it:

```bash
# Terminal 1 — serve over streamable-http
mikrotik-mcp serve --config /absolute/path/devices.json --transport streamable-http --mcp-port 8000

# Terminal 2 — connect the Inspector UI to it
bunx @modelcontextprotocol/inspector
# then in the UI choose Transport "Streamable HTTP" and URL http://127.0.0.1:8000/mcp
```

Or open the UI straight at the right target:
`http://localhost:6274/?transport=streamable-http&serverUrl=http://127.0.0.1:8000/mcp`.

## Troubleshooting

| Symptom                                                                      | Fix                                                                                |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| UI connects but tool calls error with "Failed to connect to MikroTik device" | Credentials/host are wrong or unreachable — verify with `mikrotik-mcp auth-check`. |
| No `device` dropdown though you set devices                                  | A `device` selector only appears when **more than one** device is configured.      |
| Port already in use                                                          | Set `CLIENT_PORT` / `SERVER_PORT`.                                                 |
| Want raw logs                                                                | Set `MIKROTIK_LOG_LEVEL=debug`.                                                    |
