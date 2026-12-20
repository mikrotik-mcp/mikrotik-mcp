import type { ToolEvent } from "../../types";

type Probe = "system" | "firewall" | "connections" | "companion";
const probes = new WeakMap<ToolEvent, Probe | null>();

/** Older Veyr sessions used the Python SDK default identity. Match only their bounded polling shapes. */
function legacyProbe(event: ToolEvent): Probe | null {
  if (!event.device || !event.input || event.risk !== "READ") return null;
  switch (event.tool) {
    case "get_system_identity":
    case "get_system_clock":
    case "get_connection_tracking_settings":
      return event.input === "{}" ? "companion" : null;
    case "get_interface_stats":
    case "list_firewall_connections":
    case "get_logs":
      break;
    default:
      return null;
  }
  try {
    const a = JSON.parse(event.input);
    if (event.tool === "get_interface_stats")
      return a.detail === true && a.running_only === false ? "companion" : null;
    if (event.tool === "list_firewall_connections")
      return a.protocol_filter === "tcp" &&
        a.tcp_state === "time-wait" &&
        a.detail === true &&
        a.show_ids === true &&
        a.limit === 80
        ? "connections"
        : null;
    if (a.print_as !== "terse" || a.follow) return null;
    if (a.limit === 500 && (a.topics === "system" || a.topics === "firewall")) return a.topics;
    if (!a.topics && (a.limit === 100 || a.limit === 200)) return "companion";
  } catch {
    /* Redacted or truncated inputs are not reliable signatures. */
  }
  return null;
}

/** Older Python clients discover both conntrack tools on reconnect. Gateway calls
 * carry the default device, so match their precise sequence against the TCP sample
 * instead of grouping them by the target router. Never infer a named or task client. */
function hideConntrackDiscovery(events: ToolEvent[], hidden: Set<ToolEvent>) {
  const candidates = events.filter(
    (e) =>
      !e.clientSource &&
      !e.taskId &&
      e.risk === "READ" &&
      (e.tool === "find_tools" || e.tool === "describe_tool" || probes.get(e) === "connections"),
  );
  const pending = new Map<string, ToolEvent[]>();
  const pairs: { find: ToolEvent; describe: ToolEvent }[] = [];
  for (const e of candidates.sort((a, b) => a.ts - b.ts)) {
    if (probes.get(e) === "connections") {
      for (const { find, describe } of pairs) {
        if (e.ts - find.ts <= 5000) {
          hidden.add(find);
          hidden.add(describe);
        }
      }
      pairs.length = 0;
      continue;
    }
    const key = e.tool === "find_tools" ? "query" : "name";
    const tool = ["get_connection_tracking_settings", "list_firewall_connections"].find(
      (name) => e.input === `{"${key}":"${name}"}`,
    );
    if (!tool) continue;
    if (key === "query") {
      const queue = pending.get(tool) ?? [];
      queue.push(e);
      pending.set(tool, queue);
    } else {
      const find = pending.get(tool)?.pop();
      if (find && e.ts - find.ts <= 2000) pairs.push({ find, describe: e });
    }
  }
}

/** Preserve the raw history. Only infer old polling bursts when multiple probes agree on a device. */
export function withoutVeyr(events: ToolEvent[]) {
  const hidden = new Set<ToolEvent>();
  const byDevice = new Map<string, { event: ToolEvent; kind: Probe }[]>();
  for (const e of events) {
    if (e.clientSource === "veyr" || (!e.clientSource && e.tool.startsWith("veyr_"))) {
      hidden.add(e);
      continue;
    }
    if (e.clientSource || !e.device) continue;
    if (!probes.has(e)) probes.set(e, legacyProbe(e));
    const kind = probes.get(e);
    if (!kind) continue;
    const group = byDevice.get(e.device) ?? [];
    group.push({ event: e, kind });
    byDevice.set(e.device, group);
  }
  hideConntrackDiscovery(events, hidden);
  for (const group of byDevice.values()) {
    group.sort((a, b) => a.event.ts - b.event.ts);
    let system = -Infinity,
      firewall = -Infinity,
      connections = -Infinity;
    let start = 0,
      until = -Infinity;
    for (const [i, { event, kind }] of group.entries()) {
      const t = event.ts;
      if (kind === "system") system = t;
      if (kind === "firewall") firewall = t;
      const poll = t - Math.min(system, firewall) <= 5000;
      const repeat = kind === "connections" && t - connections <= 10000;
      const previous = connections;
      if (kind === "connections") connections = t;
      if (poll || repeat) {
        const since = poll ? t - 5000 : previous;
        while (start <= i && group[start].event.ts < since) start++;
        while (start <= i) hidden.add(group[start++].event);
        until = t + 3000;
      } else if (t <= until) hidden.add(event);
    }
  }
  return events.filter((e) => !hidden.has(e));
}
