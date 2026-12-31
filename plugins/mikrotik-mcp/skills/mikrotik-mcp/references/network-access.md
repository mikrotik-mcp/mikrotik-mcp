# Network access

## Starting the plugin

The client uses stdio for MCP calls. Bun may contact the configured npm registry to resolve or fetch `@usex/mikrotik-mcp@latest` and dependencies. The server checks GitHub releases at `api.github.com` for updates. Set `disableUpdateCheck` in the configuration or supply `MIKROTIK_DISABLE_UPDATE_CHECK=true` to suppress background version checks. This setting does not control package downloads or on-demand checks.

The plugin binds its dashboard to `127.0.0.1` on the preferred port (default 9090). Use the address returned by `list_mikrotik_devices` if the port is occupied. No inbound Internet access is needed for this dashboard.

## Reaching devices

| Transport  | Destination                                                      | When to expect traffic                                                            |
| ---------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| SSH        | Configured device, TCP 22 by default, optionally via a jump host | Live reads, changes and connection checks. Safe Mode requires SSH.                |
| REST       | Configured RouterOS HTTPS service, TCP 443 by default            | When enabled on that device. Operations without a REST mapping can still use SSH. |
| MAC-Telnet | Local network, UDP 20561 by default                              | When the target uses a MAC address. Discovery may broadcast on local interfaces.  |

Confirm the selected transport and configured ports before recommending firewall changes. Dashboard health checks and enabled schedules can reach devices even when a chat is idle. A simulation on a supplied export needs no live device traffic. For a disconnected lab, also prepare local packages and leave live devices and remote integrations unconfigured.

## Data leaving the host

Tool arguments and results pass through the MCP client. The client's model provider may receive the content under its own retention policy. Limit queries to the fields needed and remove secrets, private addresses and identifying comments before sharing examples.

Check the selected feature's destination before use. Backups sent to S3 persist in the configured bucket. Webhooks, mail and messaging integrations can deliver alert details to their configured recipients. A remote embedding provider can receive text for indexing. The plugin starts with lexical search. Review provider and recipient retention before enabling these integrations.
