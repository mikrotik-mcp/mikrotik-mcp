---
title: "Getting started"
description: "Install MikroTik MCP as a plugin or CLI, connect your first RouterOS device over SSH and verify the connection."
---

This server bridges an MCP client (Claude Desktop, an agent, your own code) and
a MikroTik RouterOS device. It connects to the device over **SSH** and exposes
its configuration surface as MCP tools.

## Prerequisites

- **[Bun](https://bun.sh) ≥ 1.4.5** — the only runtime requirement.
- A reachable **RouterOS device** with SSH enabled (`/ip service` → `ssh`).
- SSH credentials: either a **password** or an **SSH private key** for a user
  with the privileges you intend to manage.

## Install

### Install the plugin

The plugin bundles the RouterOS skill with the MCP server and starts a local
dashboard. Make sure your client can find `bun` on its `PATH`. It runs
`@usex/mikrotik-mcp@latest` with `bun x`, so you can skip the global install.
Choose one method per client to avoid duplicate tools.

```sh tab="Codex"
codex plugin marketplace add mikrotik-mcp/mikrotik-mcp
codex plugin add mikrotik-mcp@mikrotik-mcp
```

```sh tab="Claude Code"
claude plugin marketplace add mikrotik-mcp/mikrotik-mcp
claude plugin install mikrotik-mcp@mikrotik-mcp
```

```sh tab="Gemini CLI"
gemini extensions install https://github.com/mikrotik-mcp/mikrotik-mcp
```

```sh tab="Antigravity CLI"
agy plugin install https://github.com/mikrotik-mcp/mikrotik-mcp
```

```sh tab="Cursor"
mkdir -p "$HOME/.cursor/plugins/local"
ln -s "$PWD/plugins/mikrotik-mcp" "$HOME/.cursor/plugins/local/mikrotik-mcp"
```

**Cursor on macOS or Linux** — Run the Cursor commands from the root of a local
[repository checkout](https://github.com/mikrotik-mcp/mikrotik-mcp), then restart Cursor.
Keep the checkout in place so the link stays valid.

**Connect your first router**

1. Open a new chat and ask **“Show my MikroTik dashboard link.”** Keep the
   client running and open the returned address, usually `http://127.0.0.1:9090`.
2. Select **Devices → Add device**. Enter the router address and SSH credentials
   only in the local dashboard, then save.
3. Ask **“Show the system identity of my router.”** If you have multiple devices,
   include the device name. Check that the returned identity matches your router.

The plugin saves its settings in `~/.mikrotik-mcp/plugin.json` by default.
See [plugin settings](/docs/guides/connecting-clients#install-the-plugin) to reuse
an existing configuration. Once connected, skip the CLI steps and go to
[Next steps](#next-steps).

### Global CLI install

```bash
bun add -g @usex/mikrotik-mcp
```

This puts a `mikrotik-mcp` binary on your `PATH`.

```bash
mikrotik-mcp --version      # prints the version, e.g. 1.0.0
mikrotik-mcp --help         # usage and all flags
```

### Manual client configuration

If you installed the plugin, skip this step. For a local client, create a
[devices.json file](/docs/guides/multi-device) and replace `/path/to/devices.json`
with its absolute path. Merge the entry into the file shown in your client's tab.
Keep existing servers and leave SSH credentials in the device file.

<!-- manual-config:start -->

```toml tab="Codex" title="~/.codex/config.toml"
[mcp_servers.mikrotik]
command = "mikrotik-mcp"
args = ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
```

```json tab="Claude Desktop" title="claude_desktop_config.json"
{
  "mcpServers": {
    "mikrotik": {
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="Claude Code" title=".mcp.json"
{
  "mcpServers": {
    "mikrotik": {
      "type": "stdio",
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="Cursor" title="~/.cursor/mcp.json"
{
  "mcpServers": {
    "mikrotik": {
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="VS Code" title=".vscode/mcp.json"
{
  "servers": {
    "mikrotik": {
      "type": "stdio",
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="Zed" title="settings.json"
{
  "context_servers": {
    "mikrotik": {
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="GitHub Copilot" title="~/.copilot/mcp-config.json"
{
  "mcpServers": {
    "mikrotik": {
      "type": "stdio",
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="Gemini CLI" title="~/.gemini/settings.json"
{
  "mcpServers": {
    "mikrotik": {
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="Antigravity CLI" title="~/.gemini/config/mcp_config.json"
{
  "mcpServers": {
    "mikrotik": {
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```json tab="Windsurf" title="~/.codeium/windsurf/mcp_config.json"
{
  "mcpServers": {
    "mikrotik": {
      "command": "mikrotik-mcp",
      "args": ["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]
    }
  }
}
```

```text tab="ChatGPT" title="Authenticated HTTPS endpoint (example)"
https://mcp.example.com/mcp
```

<!-- manual-config:end -->

Restart your client and ask for the router's system identity. If the client
cannot find `mikrotik-mcp`, use the executable's absolute path.
[ChatGPT](/docs/guides/connecting-clients#chatgpt) needs an authenticated HTTPS
endpoint or a Secure MCP Tunnel. Replace the example URL with your own endpoint.

### Run as a shared background service

After installing a package that includes the service commands:

```sh
mikrotik-mcp-service install
```

Open `http://127.0.0.1:9090` to add routers, then connect your AI clients to
`http://127.0.0.1:8000/mcp`. Update and restart later with `mikrotik-mcp-upgrade`.
The same commands support Windows, macOS and Linux with systemd. See
[Shared service deployment](/docs/guides/shared-service) for startup behavior, updates and troubleshooting.

### Run the published Docker image

Use the [Docker installation guide](/docs/guides/docker) for the official
`alimaster/mikrotik-mcp` image and its persistent configuration.

## Verify connectivity

Before wiring up a client, confirm the server can actually reach your device.
`auth-check` opens an SSH connection, runs two read-only probe commands
(`/system identity print` and `/system resource print`), prints the result, and
exits.

```bash
MIKROTIK_HOST=192.168.88.1 \
MIKROTIK_USERNAME=admin \
MIKROTIK_PASSWORD='your-password' \
mikrotik-mcp auth-check
```

Equivalent using flags (flags override env vars):

```bash
mikrotik-mcp auth-check \
  --host 192.168.88.1 \
  --username admin \
  --password 'your-password'
```

A successful run prints `Connection OK.` followed by the device identity and
resource output. On failure it prints `Connection FAILED.` and exits with a
non-zero status — check host, credentials, SSH port, and reachability.

See [Configuration](/docs/guides/configuration) for every connection option, including
key-file authentication.

### Create an SSH key from the dashboard

In **Devices → Add device / Edit settings → Authentication → SSH key**, choose
**Create key**, enter a unique name, then **Generate & select key**. The MCP host
creates an RSA-3072 pair in its user's `.ssh` directory and selects its private
file path in the unsaved device draft. Existing files are never overwritten.

Copy the displayed **public key** into `<name>.pub`, upload that file through
WinBox → Files, and import it under System → Users → SSH Keys for the intended
login user. Only the public key is returned to the browser; never upload the
private file. Importing a key can disable password SSH login for that user, so
keep an existing management session open until **Test connection** succeeds.
Creating/selecting a key does not install it on the router or save device settings.

Keys are unencrypted for unattended service use, with owner-only file permissions
on macOS/Linux. They remain on disk if the device draft is cancelled. In Docker,
persist the MCP user's `.ssh` directory separately from disposable container layers.
Native Windows creation is refused until restricted ACLs can be enforced; generate
the key with Windows OpenSSH and refresh the existing key picker instead.

## First run

Start the server. By default it speaks the **stdio** transport, which is what
Claude Desktop and most local MCP clients expect:

```bash
mikrotik-mcp serve          # or just: mikrotik-mcp
```

All diagnostic logging goes to **stderr**; stdout is reserved for the JSON-RPC
protocol stream. On startup you'll see (on stderr) a line like:

```
[mikrotik-mcp] INFO MCP server ready on stdio — the enabled tool and prompt counts
```

## Explore the catalog

List every registered tool with its risk level without connecting to a device:

```bash
mikrotik-mcp tools
```

This prints `RISK  name  title` rows and a final `the current tool and module counts`
summary. For the full reference with parameters, see the
[tool reference](/docs/reference).

## Next steps

- [Connect a client](/docs/guides/connecting-clients) (Claude Desktop, HTTP, custom).
- [Choose a transport](/docs/guides/transports) for local vs. networked deployments.
- [Use Safe Mode](/docs/guides/safe-mode) to make risky changes reversible.
