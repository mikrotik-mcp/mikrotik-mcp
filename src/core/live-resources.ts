/**
 * Live subscribable MCP resources for real-time router & server state.
 *
 * Exposes read-only snapshot resources under `mikrotik://live/*` and wires
 * MCP `resources/subscribe` + `resources/unsubscribe` handlers so clients can
 * receive `notifications/resources/updated` push events whenever server state
 * changes (alerts, tool activity, Safe Mode, or device health) without polling.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { listDevices, getConfig } from "./runtime";
import { listActiveSafeModes } from "../ssh/safe-mode";
import { logger } from "../logger";

export const LIVE_RESOURCE_URIS = {
  devices: "mikrotik://live/devices",
  safeMode: "mikrotik://live/safe-mode",
  status: "mikrotik://live/status",
} as const;

export type LiveResourceUri = (typeof LIVE_RESOURCE_URIS)[keyof typeof LIVE_RESOURCE_URIS];

const ALL_LIVE_URIS = new Set<string>(Object.values(LIVE_RESOURCE_URIS));

interface SubscriptionEntry {
  server: McpServer;
  uris: Set<string>;
}

const activeServers = new Set<SubscriptionEntry>();

/**
 * Notify every MCP client currently subscribed to `uri` that its contents
 * changed. Fire-and-forget: transport errors are swallowed so a disconnected
 * client can never disrupt tool execution or alert dispatch.
 */
export function notifyResourceUpdated(uri: string): void {
  for (const entry of activeServers) {
    if (!entry.uris.has(uri)) continue;
    try {
      void entry.server.server.sendResourceUpdated({ uri }).catch(() => {});
    } catch {
      /* best-effort notification */
    }
  }
}

/** Return the set of URIs currently subscribed on `server` (useful in tests). */
export function getSubscribedResources(server: McpServer): string[] {
  for (const entry of activeServers) {
    if (entry.server === server) return [...entry.uris];
  }
  return [];
}

/** Remove all subscription tracking for a server (e.g. on HTTP session close). */
export function clearResourceSubscriptions(server: McpServer): void {
  for (const entry of activeServers) {
    if (entry.server === server) {
      activeServers.delete(entry);
      return;
    }
  }
}

function buildDevicesPayload(): Record<string, unknown> {
  const { names, default: defaultDevice } = listDevices();
  const cfg = getConfig();
  return {
    timestamp: new Date().toISOString(),
    defaultDevice,
    count: names.length,
    devices: names.map((name) => {
      const d = cfg.devices[name];
      return {
        name,
        description: d?.description,
        host: d?.host,
        port: d?.port,
        mac: d?.mac,
        transport: d?.mac ? "mac-telnet" : d?.api ? "rest+ssh" : "ssh",
        isDefault: name === defaultDevice,
      };
    }),
  };
}

function buildSafeModePayload(): Record<string, unknown> {
  const active = listActiveSafeModes();
  return {
    timestamp: new Date().toISOString(),
    activeCount: active.length,
    sessions: active,
  };
}

function buildStatusPayload(): Record<string, unknown> {
  const { names, default: defaultDevice } = listDevices();
  const cfg = getConfig();
  return {
    timestamp: new Date().toISOString(),
    readOnly: cfg.readOnly,
    defaultDevice,
    deviceCount: names.length,
    activeSafeModes: listActiveSafeModes().length,
    memoryEnabled: cfg.memory.enabled,
    alertsEnabled: cfg.alerts?.enabled ?? false,
  };
}

/**
 * Register the subscribable `mikrotik://live/*` resources and attach
 * `resources/subscribe` + `resources/unsubscribe` handlers on `server`.
 */
export function registerLiveResources(server: McpServer): number {
  const entry: SubscriptionEntry = { server, uris: new Set() };
  activeServers.add(entry);

  const defs: Array<{
    id: string;
    uri: LiveResourceUri;
    title: string;
    description: string;
    build: () => Record<string, unknown>;
  }> = [
    {
      id: "live-devices",
      uri: LIVE_RESOURCE_URIS.devices,
      title: "Configured MikroTik Devices",
      description:
        "Live inventory of configured MikroTik routers, transports, and default target (no router I/O).",
      build: buildDevicesPayload,
    },
    {
      id: "live-safe-mode",
      uri: LIVE_RESOURCE_URIS.safeMode,
      title: "Active Safe Mode Sessions",
      description: "Current Safe Mode sessions held by this MCP server across configured routers.",
      build: buildSafeModePayload,
    },
    {
      id: "live-status",
      uri: LIVE_RESOURCE_URIS.status,
      title: "MCP Server Live Status",
      description:
        "Real-time server status summary: read-only mode, device count, active Safe Mode sessions, and enabled subsystems.",
      build: buildStatusPayload,
    },
  ];

  for (const def of defs) {
    server.registerResource(
      def.id,
      def.uri,
      {
        title: def.title,
        description: def.description,
        mimeType: "application/json",
      },
      async () => ({
        contents: [
          {
            uri: def.uri,
            mimeType: "application/json",
            text: JSON.stringify(def.build(), null, 2),
          },
        ],
      }),
    );
  }

  server.server.setRequestHandler(SubscribeRequestSchema, async (request) => {
    const uri = request.params.uri;
    if (!ALL_LIVE_URIS.has(uri)) {
      throw new Error(`Resource does not support subscriptions: ${uri}`);
    }
    entry.uris.add(uri);
    logger.debug(`MCP client subscribed to resource: ${uri}`);
    return {};
  });

  server.server.setRequestHandler(UnsubscribeRequestSchema, async (request) => {
    const uri = request.params.uri;
    entry.uris.delete(uri);
    logger.debug(`MCP client unsubscribed from resource: ${uri}`);
    return {};
  });

  return defs.length;
}
