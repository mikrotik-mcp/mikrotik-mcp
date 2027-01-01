<div align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/logo-animated.svg#still" />
    <img src="assets/logo-animated.svg" alt="MikroTik MCP" width="600" />
  </picture>
  <p><strong>Your network. One conversation.</strong><br />
  RouterOS management, diagnostics and evidence for your AI assistant.</p>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-7C3AED.svg" /></a>
  <img alt="Bun runtime" src="https://img.shields.io/badge/runtime-Bun-06B6D4.svg" />
  <a href="#test-coverage"><img alt="Unit test line coverage" src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmikrotik-mcp%2Fmikrotik-mcp%2Fcoverage-badge%2Funit-lines.json" /></a>
  <a href="https://mikrotik-mcp.usestrict.dev/docs"><img alt="Documentation" src="https://img.shields.io/badge/docs-field%20guide-1F2937.svg" /></a>
  <a href="https://glama.ai/mcp/servers/mikrotik-mcp/mikrotik-mcp"><img alt="MikroTik MCP on Glama" src="https://img.shields.io/badge/Glama-MCP%20listing-7C3AED.svg" /></a>
  <a href="https://allmcps.com/mcp/mikrotik-mcp-bun?verify=e32928c1-0947-4b16-a0a2-b1a8edb2ac1f"><img alt="MikroTik MCP on AllMCPs" src="https://allmcps.com/api/badge/mikrotik-mcp-bun" /></a>
  <a href="https://www.tensorblock.co/mcp/servers/github-mikrotik-mcp-mikrotik-mcp-5d1d19a6"><img alt="Indexed on TensorBlock MCP Index" src="https://mcp-index.tensorblock.co/v1/servers/github-mikrotik-mcp-mikrotik-mcp-5d1d19a6/badge.svg" /></a>
</div>

**MikroTik MCP** connects Claude, Codex and other MCP clients to one or more MikroTik routers. Inspect the network, investigate a connection, preview changes and verify the result. The server runs on **Bun** and uses SSH by default; no agent is required on the router.

**[Documentation website →](https://mikrotik-mcp.usestrict.dev/docs)** · [Getting started](https://mikrotik-mcp.usestrict.dev/docs/guides/getting-started) · [AI installation prompt](https://mikrotik-mcp.usestrict.dev/docs/guides/installation-assistant) · [Tool reference](https://mikrotik-mcp.usestrict.dev/docs/reference) · [Central Proxy Portal](https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal)

## Get connected

### Before you install

The plugin runs Bun locally and opens a dashboard on `127.0.0.1`. Bun may download packages and the server checks GitHub for updates. Live operations use SSH by default. To try the firewall simulator without a router login, use a sanitized export.

Enter credentials locally. Saving a device writes to `~/.mikrotik-mcp/plugin.json` or the file selected by `MIKROTIK_CONFIG_FILE`. Dashboard history, Memory and backups can retain network details. Tool results may reach your client's model provider.

Start with a scoped RouterOS account. For inspection, enable `readOnly`. Review the [permission map](skills/mikrotik-mcp/references/permissions.md), [credential sources](skills/mikrotik-mcp/references/credentials.md), [network destinations](skills/mikrotik-mcp/references/network-access.md), [local storage](skills/mikrotik-mcp/references/data-storage.md) and [rollback procedure](skills/mikrotik-mcp/references/safety.md) before enabling writes.

### Install the plugin

Install [Bun](https://bun.sh) and make sure your client can find `bun` on its `PATH`. The plugin runs `@usex/mikrotik-mcp@latest` with `bun x` and starts the local dashboard automatically.

**Codex**

```sh
codex plugin marketplace add mikrotik-mcp/mikrotik-mcp
codex plugin add mikrotik-mcp@mikrotik-mcp
```

**Claude Code**

```sh
claude plugin marketplace add mikrotik-mcp/mikrotik-mcp
claude plugin install mikrotik-mcp@mikrotik-mcp
```

**Gemini CLI**

```sh
gemini extensions install https://github.com/mikrotik-mcp/mikrotik-mcp
```

**Antigravity CLI**

```sh
agy plugin install https://github.com/mikrotik-mcp/mikrotik-mcp
```

**Cursor on macOS or Linux**

Run these commands from the repository root to link [the plugin folder](plugins/mikrotik-mcp), then restart Cursor. Keep the checkout in place.

```sh
mkdir -p "$HOME/.cursor/plugins/local"
ln -s "$PWD/plugins/mikrotik-mcp" "$HOME/.cursor/plugins/local/mikrotik-mcp"
```

For the server alone, [add to Cursor](https://cursor.com/en/install-mcp?name=mikrotik&config=eyJjb21tYW5kIjoiYnVuIiwic3RhcnR1cF90aW1lb3V0X3NlYyI6MzAwLCJhcmdzIjpbIngiLCItLWJ1biIsIi0tcGFja2FnZSIsIkB1c2V4L21pa3JvdGlrLW1jcEBsYXRlc3QiLCJtaWtyb3Rpay1tY3AiLCJzZXJ2ZSIsIi0tdHJhbnNwb3J0Iiwic3RkaW8iLCItLXBsdWdpbiIsIi0tZGFzaGJvYXJkIiwiLS1kYXNoYm9hcmQtaG9zdCIsIjEyNy4wLjAuMSJdLCJlbnZfdmFycyI6WyJNSUtST1RJS19DT05GSUdfRklMRSIsIk1JS1JPVElLX0RBU0hCT0FSRF9fUE9SVCJdLCJlbnYiOnsiQlVOX09QVElPTlMiOiItLW5vLWVudi1maWxlIn19).

Open a new chat and ask **“Show my MikroTik dashboard link.”** Open the returned address (normally [127.0.0.1:9090](http://127.0.0.1:9090)), then choose **Devices → Add device**. Enter credentials only in the dashboard. The plugin saves your settings in `~/.mikrotik-mcp/plugin.json`. See [client setup](docs/content/docs/guides/connecting-clients.md#install-the-plugin) to reuse an existing configuration.

### Configure an MCP client manually

Install [Bun](https://bun.sh) (the project pins its tested version in `package.json`), then:

```sh
bun add -g @usex/mikrotik-mcp
mikrotik-mcp --help
```

For clients that use `mcpServers`, replace the example host, username and key path in this entry:

```json
{
  "mcpServers": {
    "mikrotik": {
      "command": "mikrotik-mcp",
      "args": ["serve"],
      "env": {
        "MIKROTIK_HOST": "192.168.88.1",
        "MIKROTIK_USERNAME": "automation",
        "MIKROTIK_KEY_FILENAME": "/absolute/path/to/private-key"
      }
    }
  }
}
```

For **Codex**, add this table to `~/.codex/config.toml` and replace the path with your [device file](docs/content/docs/guides/multi-device.md).

```toml
[mcp_servers.mikrotik]
command = "mikrotik-mcp"
args = ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
```

[Manual client configuration](https://mikrotik-mcp.usestrict.dev/docs/guides/connecting-clients#local-stdio-template) includes examples for Claude Desktop, Claude Code, Cursor, VS Code, GitHub Copilot, Gemini CLI, Antigravity CLI, Windsurf, Zed and ChatGPT.

Import the matching **public** key into the intended RouterOS user, then verify connectivity with `auth-check` before making changes. The [setup guide](https://mikrotik-mcp.usestrict.dev/docs/guides/getting-started) covers passwords, key creation and troubleshooting. Prefer one shared process? Follow [service deployment](https://mikrotik-mcp.usestrict.dev/docs/guides/shared-service) and [client configuration](https://mikrotik-mcp.usestrict.dev/docs/guides/connecting-clients). Docker is optional.

## Practice without a router connection

Open [Interactive Learning Lab](docs/content/docs/dashboard/learning-lab.md) under **Diagnostics → Learning Lab** or ask your client to call `learning_lab` with `{}`. Try ten guided scenarios with synthetic data, trace a packet, check your answers and resume from either interface. The tutor uses local references by default. AI explanations require an explicit Ollama model.

## Explore the dashboard

Open **Diagnostics → Automation Studio** to rehearse event workflows, compare filter policies, allocate IPv4 space, inspect incidents, parse RouterOS output and model outages. [Network automation guide](docs/network-automation.md) covers recorder privacy, optional NetBox access, Atlas fleet controls, multi-router CHR tests and one-shot service route switches with verified rollback.

[RouterOS Atlas](docs/content/docs/dashboard/atlas.md) links 14 dedicated pages in **RouterOS Intelligence**, **Fleet Operations** and **Security & Governance**. MCP and Docker automatically install Rosetta, check for updates daily and keep the last verified database available offline. Open **Knowledge Base → Changelog** for release notes and article changes. Open **Network → RouterOS Atlas → Connections** to select another file, disconnect the library or manage the MCP tools.

```sh
mikrotik-mcp serve --config /absolute/path/devices.json \
  --dashboard --dashboard-host 127.0.0.1 --dashboard-port 9090
```

Open `http://127.0.0.1:9090`. The dashboard brings together:

- **Network operations:** device setup, address failover, routing, Wi-Fi, VPN sessions and user accounting.
- **Investigation:** client paths, packet and flow evidence, service checks, site activity and incident timelines.
- **Controlled changes:** plans, Safe Mode, access scope, transactions, rollouts, snapshots and recovery workflows.
- **MCP workspace:** tool-call tracing, configuration, memory, prompts and module controls.
- **Enterprise MCP & observability:** live `notifications/progress` updates, interactive MCP Elicitation approvals, [live resource subscriptions](docs/content/docs/guides/live-subscriptions.md), OAuth 2.1/OIDC JWT + JWKS authentication with RBAC roles (`viewer`, `vpn-operator`, `firewall-admin`, `operator`, `admin`) and sliding-window rate limiting on Streamable HTTP, native RouterOS 6.43+ Binary API/API-SSL (`8728`/`8729`) client, GitOps config history/diff/revision tools, and zero-dependency OpenTelemetry OTLP/HTTP tracing (`OTEL_EXPORTER_OTLP_ENDPOINT`).

Subscribe to `mikrotik://live/timeline` to follow calls and network events on one MCP connection. Open [Network replay](docs/public/live-replay.html) locally to explore a simulated two-router outage or load a saved timeline. The viewer works offline.

Use [operational memory](docs/content/docs/dashboard/memory.md#operational-memory) to search recorded tasks, trace a change to its verification, compare explicitly shared outcomes and export anonymized ATIF trajectories.

See [every dashboard page](https://mikrotik-mcp.usestrict.dev/docs/dashboard), with full-page previews and instructions for its controls and limitations.

### MikroTik MCP in action

A build passes, then p95 latency jumps to 246 ms. In **Trace 042**, a developer uses MikroTik MCP to recall a previous incident, identify the busiest sender from NetFlow records and test an upload limit on a simulated link.

<!-- Keep the attachment URL in its own paragraph for inline playback on GitHub. -->

https://github.com/user-attachments/assets/24b83c32-1e5f-402f-a299-28cc7c06d733

93 seconds · English narration and captions · 720p · Synthetic NetFlow data

## Documentation

Read the [official documentation](https://mikrotik-mcp.usestrict.dev/docs) for installation, dashboard guides, the tool catalog, configuration and prompts.

| Start here                                                                      | Continue with                                                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Configuration](https://mikrotik-mcp.usestrict.dev/docs/guides/configuration)   | [Multiple routers and failover](https://mikrotik-mcp.usestrict.dev/docs/guides/endpoint-failover) |
| [Docker and persistence](https://mikrotik-mcp.usestrict.dev/docs/guides/docker) | [Official Docker images](https://mikrotik-mcp.usestrict.dev/docs/guides/docker-publishing)        |
| [Security and access](https://mikrotik-mcp.usestrict.dev/docs/guides/security)  | [Safe Mode](https://mikrotik-mcp.usestrict.dev/docs/guides/safe-mode)                             |
| [Portal Atlas](https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal)     | [Architecture](https://mikrotik-mcp.usestrict.dev/docs/guides/architecture)                       |

Only manage routers you are authorized to control. Use scoped credentials, review write operations and keep recoverable backups. Safe Mode and multi-device rollback have practical limits; they do not replace verification.

## Test coverage

The badge shows the percentage of executable lines in `src/` covered by Vitest on `master`. The [CI run summary](https://github.com/mikrotik-mcp/mikrotik-mcp/actions/workflows/ci.yml?query=branch%3Amaster) also shows how many additional lines the Bun integration tests cover. Download the **test-coverage** artifact for the per-file HTML report and LCOV data.

Run `bun run test:coverage:report` locally and open `coverage/index.html` for unit coverage or `coverage/summary.md` for both suites. See [coverage scope and thresholds](.github/maintainers/development.md#coverage-reports).

## Contributing

[Report a bug](https://github.com/mikrotik-mcp/mikrotik-mcp/issues/new?template=bug_report.md), improve a setup guide, or [add a RouterOS tool](CONTRIBUTING.md#adding-a-tool). The [contributing guide](CONTRIBUTING.md) covers testing without a router and submitting a pull request.

For larger changes, [discuss your idea first](https://github.com/mikrotik-mcp/mikrotik-mcp/discussions). Please [report security vulnerabilities privately](https://github.com/mikrotik-mcp/mikrotik-mcp/security/advisories/new).

<a href="https://github.com/mikrotik-mcp/mikrotik-mcp/graphs/contributors">
  <img src="https://raw.githubusercontent.com/mikrotik-mcp/mikrotik-mcp/contributors/contributors.svg" alt="Contributors to MikroTik MCP" />
</a>

## License

[MIT](LICENSE). Made by [Ali Torki](https://github.com/ali-master) and contributors.

### Scheduled tunnel bandwidth tests

The dashboard and Raycast support manual and scheduled inter-router bandwidth tests with read-only path preflight, bounded load, persisted history, charts and selected-test comparisons. Optional Raycast background polling dispatches native macOS result notifications, including failures. Source interface/address fields describe route expectations, not forced binding. See the [bandwidth testing guide](https://mikrotik-mcp.usestrict.dev/docs/guides/bandwidth-tests) for setup, credentials, restart behavior and notification requirements.
