---
title: "Official Docker images"
description: "Find the MCP server, Portal Atlas and relay images and verify your selected release in Docker Hub."
---

| Service                           | Official Docker Hub image                                                                     | Installation                                                                    |
| --------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| MCP server and dashboard          | [alimaster/mikrotik-mcp](https://hub.docker.com/r/alimaster/mikrotik-mcp)                     | [Docker deployment](/docs/guides/docker)                                        |
| Portal Atlas and WhatsApp gateway | [alimaster/mikrotik-portal-atlas](https://hub.docker.com/r/alimaster/mikrotik-portal-atlas)   | [Portal Atlas setup](/docs/guides/proxy-portal)                                 |
| SOCKS5                            | [alimaster/mikrotik-socks5-access](https://hub.docker.com/r/alimaster/mikrotik-socks5-access) | [SOCKS5 setup](/docs/guides/telegram-proxy-images#configure-socks5)             |
| Telegram MTProxy                  | [alimaster/mikrotik-telemt-usage](https://hub.docker.com/r/alimaster/mikrotik-telemt-usage)   | [Telegram setup](/docs/guides/telegram-proxy-images#configure-telegram-mtproxy) |

## Select a release

Each image has its own version numbers. Pin a version tag for scheduled upgrades, or pin the published index digest for an immutable reference. The `latest` tag follows the image publisher's selected release. Docker chooses the matching Linux architecture from the published index.

```sh
docker buildx imagetools inspect alimaster/mikrotik-portal-atlas:1.5.0
docker pull alimaster/mikrotik-portal-atlas:1.5.0
```

Record the top-level `Digest` and check for the host's platform. On RouterOS, select this release in the container's remote-image field and follow the service guide for its network, mounts and credentials. Pulling an image leaves running services on their existing deployment until you schedule the upgrade.

MCP release maintainers can consult the [contributor guide](https://github.com/mikrotik-mcp/mikrotik-mcp/blob/master/CONTRIBUTING.md). [Previous publication records](/docs/guides/docker-publication-history) include verification details for earlier releases.
