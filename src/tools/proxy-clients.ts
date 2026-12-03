import { disconnectInput, disconnectProxyUser } from "../core/proxy-client-control";
import { defineTool, WRITE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { resolveDeviceName } from "../core/runtime";
export const proxyClientTools: ToolModule = [
  defineTool({
    name: "disconnect_proxy_user",
    title: "Disconnect Proxy Sessions for One Account",
    description:
      "End the current connections of one named user of a managed SOCKS5, WhatsApp or Telegram proxy. Keeps protocol eligibility and credentials. On WhatsApp the named user's portal leases also end and shared-IP tunnels may continue for other accounts. Requires a runtime supporting a confirmed, targeted disconnect.",
    annotations: WRITE,
    hostOnly: true,
    inputSchema: disconnectInput.shape,
    async handler(args, ctx) {
      const result = await disconnectProxyUser(resolveDeviceName(ctx.device), args);
      return { text: "The proxy confirmed the targeted disconnect.", structuredContent: result };
    },
  }),
];
