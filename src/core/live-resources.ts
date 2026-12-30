import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ErrorCode,
  McpError,
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { evaluateAccess, getAccessPolicy } from "./access";
import { getConfig, listDevices, onConfigChanged } from "./runtime";
import { publishLiveEvent, watchLiveEvents } from "./live-events";
import type { LiveEvent } from "./live-events";
import { listActiveSafeModes } from "../ssh/safe-mode";
import { correlateIncidents, incidentSignal } from "./live-incidents";
import type { RecordedEvent } from "./live-incidents";
import { getDeviceLoss } from "../observability/packet-loss";
import { getDeviceStatus } from "../observability/health";
import { subscribeInterfaces } from "../observability/interface-stats";
import type { InterfaceSample } from "../observability/interface-stats";

const prefix = "mikrotik://live/";
const resources = {
  devices: ["Configured MikroTik Devices", "Enabled routers and their live resource links."],
  safeMode: [
    "Active Safe Mode Sessions",
    "Sessions, commits, disconnects and unverified rollback requests.",
  ],
  status: ["MCP Server Live Status", "Server configuration and active Safe Mode count."],
  health: [
    "Fleet health",
    "Cached probe metrics and reachability. Unknown until probed. No new router reads.",
  ],
  incidents: [
    "Incident timeline",
    "Pair outages, drift, alert and link transitions with recoveries and preceding changes on this connection.",
  ],
  loss: [
    "Management path loss",
    "Cached TCP probe loss and jitter per management address. No new probes.",
  ],
  logs: ["Log activity", "Counts by severity from active dashboard log streams, without messages."],
  wifi: ["WiFi load", "Radio and client counts from CAPsMAN sampling."],
  vpn: ["OpenVPN load", "Session counts from OpenVPN history sampling."],
  traffic: [
    "Client traffic",
    "Totals from active dashboard client feeds. Never starts accounting.",
  ],
  timeline: [
    "Live timeline",
    "This connection's tool calls alongside network events, in observation order.",
  ],
  tools: ["Tool activity", "Tool, risk, result and duration on this connection."],
  changes: [
    "Change attempts",
    "Non-read tool calls on this connection, including failed attempts.",
  ],
  failures: [
    "Failures",
    "Failed calls and operations, offline routers and unexpected Safe Mode closures.",
  ],
  alerts: ["Alert transitions", "Alert rules firing and resolving."],
  drift: ["Configuration drift", "Drift detected and resolved against baselines."],
  attacks: ["Attack incidents", "New incidents and changes to their confidence or stage."],
  audits: ["Scheduled audits", "Audit changes selected for notification."],
  rollouts: ["Fleet rollouts", "Staged rollout actions and outcomes."],
  transactions: ["Distributed transactions", "Transaction actions and outcomes."],
} as const;

export const LIVE_RESOURCE_URIS = {
  devices: "mikrotik://live/devices",
  safeMode: "mikrotik://live/safe-mode",
  status: "mikrotik://live/status",
  health: "mikrotik://live/health",
  incidents: "mikrotik://live/incidents",
  loss: "mikrotik://live/loss",
  logs: "mikrotik://live/logs",
  wifi: "mikrotik://live/wifi",
  vpn: "mikrotik://live/vpn",
  traffic: "mikrotik://live/traffic",
  timeline: "mikrotik://live/timeline",
  tools: "mikrotik://live/tools",
  changes: "mikrotik://live/changes",
  failures: "mikrotik://live/failures",
  alerts: "mikrotik://live/alerts",
  drift: "mikrotik://live/drift",
  attacks: "mikrotik://live/attacks",
  audits: "mikrotik://live/audits",
  rollouts: "mikrotik://live/rollouts",
  transactions: "mikrotik://live/transactions",
} as const satisfies Record<keyof typeof resources, string>;
export type LiveResourceUri = (typeof LIVE_RESOURCE_URIS)[keyof typeof LIVE_RESOURCE_URIS];

const templates = {
  device: ["device", "Health, Safe Mode and timeline for one configured device key."],
  interfaces: [
    "device",
    "Subscribe to start shared interface sampling every two seconds. Unsubscribe to stop.",
  ],
  tool: ["tool", "Calls to one enabled tool on this connection."],
  module: ["slug", "Calls to a catalog module on this connection."],
} as const;

type Topic = keyof typeof resources | keyof typeof templates;
interface Watch {
  topic: Topic;
  key?: string;
  events: RecordedEvent[];
  dropped: number;
  revision: number;
  sample?: InterfaceSample;
  stop?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  sending?: boolean;
  dirty?: boolean;
}

interface SubscriptionSession {
  watches: Map<string, Watch>;
  valid: () => boolean;
  remove: (uri: string) => void;
}
const active = new Map<McpServer, SubscriptionSession>();
const HISTORY = 40;

export function getSubscribedResources(server: McpServer): string[] {
  return [...(active.get(server)?.watches.keys() ?? [])];
}

export function clearResourceSubscriptions(server: McpServer): void {
  const session = active.get(server);
  if (session) for (const uri of session.watches.keys()) session.remove(uri);
}

function send(server: McpServer, uri: string, watch: Watch): void {
  const session = active.get(server);
  if (session?.watches.get(uri) !== watch) return;
  if (!session.valid()) {
    clearResourceSubscriptions(server);
    return;
  }
  if (watch.sending) {
    watch.dirty = true;
    return;
  }
  watch.sending = true;
  const done = () => {
    watch.sending = false;
    if (watch.dirty && session.watches.get(uri) === watch) schedule(server, uri, watch);
  };
  try {
    void server.server.sendResourceUpdated({ uri }).then(done, done);
  } catch {
    done();
  }
}

// Bound bursts while keeping every event in the read-back window.
function schedule(server: McpServer, uri: string, watch: Watch) {
  if (watch.timer) return;
  watch.timer = setTimeout(() => {
    watch.timer = undefined;
    watch.dirty = false;
    send(server, uri, watch);
  }, 50);
  watch.timer.unref?.();
}

export function notifyResourceUpdated(uri: string): void {
  for (const [server, { watches }] of active) {
    const watch = watches.get(uri);
    if (watch) send(server, uri, watch);
  }
}

onConfigChanged(() => publishLiveEvent({ kind: "config" }));

const source = {
  "safe-mode": "safe_mode_status",
  health: "get_system_resources",
  reachability: "get_system_resources",
  drift: "config_check_drift",
  alert: "get_alert_history",
  audit: "list_schedules",
  attack: "list_attack_incidents",
  rollout: "rollout_status",
  transaction: "get_transaction_status",
  link: "get_interface_stats",
  loss: "list_mikrotik_devices",
  logs: "get_logs",
  wifi: "run_capsman_audit",
  vpn: "list_ovpn_sessions",
  traffic: "get_device_traffic",
} as const;

function matches({ topic, key }: Watch, e: LiveEvent, module?: string) {
  switch (topic) {
    case "devices":
      return e.kind === "config";
    case "safeMode":
    case "status":
      return e.kind === "safe-mode" || e.kind === "config";
    case "health":
      return e.kind === "health" || e.kind === "reachability" || e.kind === "config";
    case "loss":
      return e.kind === "loss" || e.kind === "config";
    case "traffic":
    case "logs":
    case "wifi":
    case "vpn":
      return topic === e.kind;
    case "incidents":
      return !!incidentSignal(e) || (e.kind === "tool" && e.risk !== "READ" && e.ok);
    case "timeline":
      return (
        e.kind !== "health" &&
        e.kind !== "loss" &&
        e.kind !== "traffic" &&
        (e.kind !== "logs" || e.errors + e.critical + e.warnings > 0)
      );
    case "device":
      return (e.device === key && e.kind !== "loss" && e.kind !== "traffic") || e.kind === "config";
    case "interfaces":
      return e.kind === "link" && e.device === key;
    case "tools":
      return e.kind === "tool";
    case "tool":
      return e.kind === "tool" && e.tool === key;
    case "module":
      return e.kind === "tool" && module === key;
    case "changes":
      return e.kind === "tool" && e.risk !== "READ";
    case "failures":
      return (
        ("ok" in e && !e.ok) ||
        (e.kind === "reachability" && e.state === "offline") ||
        (e.kind === "link" && e.state === "down") ||
        (e.kind === "safe-mode" && (e.state === "dropped" || e.state === "failed"))
      );
    case "alerts":
      return e.kind === "alert";
    case "attacks":
      return e.kind === "attack";
    case "audits":
      return e.kind === "audit";
    case "drift":
      return e.kind === "drift";
    case "rollouts":
      return e.kind === "rollout";
    case "transactions":
      return e.kind === "transaction";
  }
}

function health(device: string) {
  const { reachable, checkedAt, latencyMs, cpuLoad, memUsedPct, hddUsedPct, uptime } =
    getDeviceStatus(device);
  return { device, reachable, checkedAt, latencyMs, cpuLoad, memUsedPct, hddUsedPct, uptime };
}

function interfaceSnapshot(sample?: InterfaceSample) {
  if (!sample) return { state: "waiting" };
  if (sample.error) return { state: "unavailable", sampledAt: sample.ts };
  const interfaces = sample.interfaces.map(
    ({
      name,
      type,
      running,
      disabled,
      rxRate,
      txRate,
      rxDrops,
      txDrops,
      rxErrors,
      txErrors,
      linkDowns,
    }) => ({
      name,
      type,
      running,
      disabled,
      rxBps: rxRate,
      txBps: txRate,
      rxDrops,
      txDrops,
      rxErrors,
      txErrors,
      linkDowns,
    }),
  );
  return { state: "ready", sampledAt: sample.ts, interfaces };
}

function unavailable(): never {
  throw new McpError(
    ErrorCode.InvalidParams,
    "Resource does not support subscriptions or is unavailable",
  );
}

export function registerLiveResources(
  server: McpServer,
  options: {
    hasTool?: (tool: string) => boolean;
    modules?: ReadonlyMap<string, string>;
    expiresAt?: () => number;
  } = {},
): number {
  const watches = new Map<string, Watch>();
  let detach: (() => void) | undefined;
  let sequence = 0;
  const valid = () => {
    const policy = getAccessPolicy();
    const expires = policy.enabled ? policy.scope.expiresAt : undefined;
    return Date.now() < Math.min(expires ?? Infinity, options.expiresAt?.() ?? Infinity);
  };
  const enabled = (name: string) =>
    Object.hasOwn(getConfig().devices, name) && !getConfig().devices[name]!.disabled;
  const allowed = (tool: string, device?: string) =>
    valid() &&
    (!options.hasTool || options.hasTool(tool)) &&
    (device === undefined || enabled(device)) &&
    evaluateAccess(getAccessPolicy(), { tool, device, risk: "READ", now: Date.now() }).allowed;
  const visible = (e: LiveEvent) => {
    if (e.kind === "config") return valid();
    if (e.kind === "link" && !allowed("list_interfaces", e.device)) return false;
    const policy = getAccessPolicy();
    if (
      !e.device &&
      policy.enabled &&
      (policy.scope.noDevices || policy.scope.devices?.length || policy.scope.denyDevices?.length)
    )
      return false;
    return allowed(e.kind === "tool" ? e.tool : source[e.kind], e.device);
  };
  const canSample = (device: string) =>
    allowed("list_interfaces", device) && allowed("get_interface_stats", device);

  function resolve(uri: string): { topic: Topic; key?: string } {
    if (!valid()) unavailable();
    for (const [topic, value] of Object.entries(LIVE_RESOURCE_URIS)) {
      if (value === uri) return { topic: topic as Topic };
    }
    const [topic, encoded] = uri.slice(prefix.length).split("/");
    if (!encoded || !topic || !Object.hasOwn(templates, topic)) unavailable();
    let key: string;
    try {
      key = decodeURIComponent(encoded);
    } catch {
      return unavailable();
    }
    if (key === "." || key === ".." || uri !== `${prefix + topic}/${encodeURIComponent(key)}`)
      unavailable();
    if (topic === "device" && !allowed("list_mikrotik_devices", key)) unavailable();
    if (topic === "interfaces" && !canSample(key)) unavailable();
    if (topic === "tool" && (!options.hasTool || !allowed(key))) unavailable();
    if (
      topic === "module" &&
      !Array.from(options.modules ?? []).some(([tool, slug]) => slug === key && allowed(tool))
    )
      unavailable();
    return { topic: topic as Topic, key };
  }

  function remove(uri: string) {
    const watch = watches.get(uri);
    if (!watch) return;
    watches.delete(uri);
    clearTimeout(watch.timer);
    watch.stop?.();
    if (!watches.size) {
      detach?.();
      active.delete(server);
    }
  }

  function record(event: LiveEvent) {
    if (!valid()) {
      clearResourceSubscriptions(server);
      return;
    }
    if (!visible(event)) return;
    const module = event.kind === "tool" ? options.modules?.get(event.tool) : undefined;
    const entry = { sequence: ++sequence, at: Date.now(), event };
    for (const [uri, watch] of watches) {
      if (
        event.kind === "config" &&
        watch.key &&
        (watch.topic === "device" || watch.topic === "interfaces")
      ) {
        if (
          watch.topic === "interfaces"
            ? !canSample(watch.key)
            : !allowed("list_mikrotik_devices", watch.key)
        ) {
          remove(uri);
          continue;
        }
      }
      if (!matches(watch, event, module)) continue;
      if (event.kind !== "health" && event.kind !== "loss") {
        watch.events.push(entry);
        if (watch.events.length > HISTORY) {
          watch.events.shift();
          watch.dropped++;
        }
      }
      watch.revision++;
      schedule(server, uri, watch);
    }
  }

  function startInterfaces(uri: string, watch: Watch, device: string) {
    const authorized = () => {
      if (watches.get(uri) !== watch) return false;
      if (canSample(device)) return true;
      remove(uri);
      return false;
    };
    return subscribeInterfaces(
      device,
      (sample) => {
        if (!authorized()) return;
        const previous = watch.sample;
        watch.sample = sample;
        watch.revision++;
        schedule(server, uri, watch);
        if (!previous || previous.error || sample.error) return;
        const before = new Map(previous.interfaces.map((row) => [row.name, row]));
        for (const row of sample.interfaces) {
          const old = before.get(row.name);
          if (!old || old.type !== row.type || old.mac !== row.mac) continue;
          if (old.running !== row.running || old.disabled !== row.disabled)
            record({
              kind: "link",
              device,
              name: row.name,
              state: row.disabled ? "disabled" : row.running ? "up" : "down",
            });
        }
      },
      authorized,
    );
  }

  function snapshot(topic: Topic, key?: string) {
    const cfg = getConfig();
    if (topic === "loss")
      return {
        devices: listDevices()
          .names.filter((name) => allowed(source.loss, name))
          .map((device) => {
            const dc = cfg.devices[device]!;
            const hosts = new Set([dc.host, ...(dc.fallbackHosts ?? [])]);
            const loss = getDeviceLoss(device, dc.host);
            return {
              device,
              addresses: loss?.addresses.filter((a) => hosts.has(a.host)) ?? [],
              primaryJitterMs: loss?.host === dc.host ? (loss?.jitterMs ?? null) : null,
            };
          }),
      };
    if (topic === "health")
      return {
        devices: listDevices()
          .names.filter((name) => allowed(source.health, name))
          .map(health),
      };
    if (topic === "device" && key)
      return {
        device: key,
        health: allowed(source.health, key) ? health(key) : undefined,
        safeMode: allowed(source["safe-mode"], key)
          ? listActiveSafeModes().some((s) => s.device === key)
          : undefined,
      };
    if (topic !== "devices" && topic !== "safeMode" && topic !== "status") return {};
    const sessions = listActiveSafeModes().filter((s) => allowed(source["safe-mode"], s.device));
    if (topic === "safeMode") return { activeCount: sessions.length, sessions };
    const names = listDevices().names.filter((name) => allowed("list_mikrotik_devices", name));
    const defaultDevice = names.includes(cfg.defaultDevice) ? cfg.defaultDevice : undefined;
    if (topic === "status")
      return {
        readOnly: cfg.readOnly,
        defaultDevice,
        deviceCount: names.length,
        activeSafeModes: sessions.length,
        memoryEnabled: cfg.memory.enabled,
        alertsEnabled: cfg.alerts?.enabled ?? false,
      };
    return {
      defaultDevice,
      count: names.length,
      devices: names.map((name) => {
        const d = cfg.devices[name]!;
        return {
          name,
          description: d.description,
          host: d.host,
          port: d.port,
          mac: d.mac,
          transport: d.mac ? "mac-telnet" : d.api ? "rest+ssh" : "ssh",
          isDefault: name === defaultDevice,
          live: `${prefix}device/${encodeURIComponent(name)}`,
          interfaces: canSample(name)
            ? `${prefix}interfaces/${encodeURIComponent(name)}`
            : undefined,
        };
      }),
    };
  }

  const read = async (url: URL) => {
    const uri = url.href;
    const { topic, key } = resolve(uri);
    const watch = watches.get(uri);
    const entries = (watch?.events ?? []).filter((entry) => visible(entry.event));
    const events = entries.map(({ sequence, at, event }) => ({
      sequence,
      at,
      ...event,
      module: event.kind === "tool" ? options.modules?.get(event.tool) : undefined,
    }));
    const payload = {
      timestamp: new Date().toISOString(),
      subscribed: !!watch,
      revision: watch?.revision ?? 0,
      dropped: watch?.dropped ?? 0,
      ...snapshot(topic, key),
      ...(topic === "interfaces" ? { device: key, ...interfaceSnapshot(watch?.sample) } : {}),
      incidents:
        topic === "incidents" || topic === "timeline" || topic === "device"
          ? correlateIncidents(entries)
          : undefined,
      events,
    };
    return {
      contents: [{ uri, mimeType: "application/json", text: JSON.stringify(payload, null, 2) }],
    };
  };

  for (const [key, [title, description]] of Object.entries(resources)) {
    const uri = LIVE_RESOURCE_URIS[key as keyof typeof resources];
    server.registerResource(
      `live-${uri.slice(prefix.length)}`,
      uri,
      { title, description, mimeType: "application/json" },
      read,
    );
  }
  for (const [topic, [param, description]] of Object.entries(templates)) {
    const template = new ResourceTemplate(`${prefix + topic}/{${param}}`, { list: undefined });
    server.registerResource(
      `live-${topic}`,
      template,
      { description, mimeType: "application/json" },
      read,
    );
  }

  server.server.setRequestHandler(SubscribeRequestSchema, async ({ params: { uri } }) => {
    const target = resolve(uri);
    if (watches.has(uri)) return {};
    if (watches.size >= 64)
      throw new McpError(ErrorCode.InvalidParams, "At most 64 live subscriptions per connection");
    const watch: Watch = { ...target, revision: 0, dropped: 0, events: [] };
    if (!watches.size) {
      active.set(server, { watches, valid, remove });
      detach = watchLiveEvents(server, record);
    }
    watches.set(uri, watch);
    try {
      if (target.topic === "interfaces" && target.key)
        watch.stop = startInterfaces(uri, watch, target.key);
    } catch (error) {
      remove(uri);
      throw error;
    }
    return {};
  });
  server.server.setRequestHandler(UnsubscribeRequestSchema, async ({ params: { uri } }) => {
    remove(uri);
    return {};
  });
  const previous = server.server.onclose;
  server.server.onclose = () => {
    clearResourceSubscriptions(server);
    previous?.();
  };
  return Object.keys(resources).length;
}
