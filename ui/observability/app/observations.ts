import type { DevicesPayload, TopologyPayload } from "../types";
import type { FlightRecord } from "../../../src/flight-recorder/model";

export interface Observation {
  at: number;
  received: number;
  source: "Tab" | "Recorder" | "Incident" | "Health history";
  cpu?: number;
  memory?: number;
  reachable: boolean | null;
  links?: number;
  graphAt?: number;
  peers?: string[];
  ports?: number;
  running?: number;
  gaps: number;
  spacing: number;
}
export type BufferMap = Map<string, Observation[]>;
export function observe(
  previous: BufferMap,
  fleet: DevicesPayload,
  graph: TopologyPayload | null,
  now: number,
) {
  const next: BufferMap = new Map();
  for (const { name, status, history } of fleet.devices) {
    const at = status.checkedAt;
    const rows = (previous.get(name) ?? []).filter((s) => s.at >= now - 3600000);
    if (!rows.length) {
      for (const h of history ?? []) {
        if (h.ts < now - 3600000 || !at || h.ts >= at || h.ts <= (rows.at(-1)?.at ?? 0)) continue;
        rows.push({
          at: h.ts,
          received: now,
          source: "Health history",
          cpu: h.cpuLoad ?? undefined,
          memory: h.memUsedPct ?? undefined,
          reachable: h.latencyMs == null ? null : true,
          gaps: 0,
          spacing: 30000,
        });
      }
    }
    const last = rows.at(-1);
    if (at && at >= now - 3600000 && at <= now + 10000 && (!last || at > last.at)) {
      rows.push({
        at,
        received: now,
        source: "Tab",
        cpu: status.reachable ? status.cpuLoad : undefined,
        memory: status.reachable ? status.memUsedPct : undefined,
        reachable: status.reachable,
        gaps: 0,
        spacing: 30000,
      });
    }
    const latest = rows.at(-1);
    if (
      graph &&
      latest &&
      latest.source === "Tab" &&
      latest.graphAt == null &&
      Math.abs(graph.generatedAt - latest.at) <= 5000 &&
      graph.nodes.some((n) => n.id === name)
    ) {
      const peers = graph.edges
        .filter((e) => e.from === name || e.to === name)
        .map((e) => (e.from === name ? e.to : e.from));
      rows[rows.length - 1] = {
        ...latest,
        graphAt: graph.generatedAt,
        links: peers.length,
        peers: peers.slice(0, 8).map((id) => graph.nodes.find((n) => n.id === id)?.label ?? "Peer"),
      };
    }
    next.set(name, rows.slice(-360));
  }
  return next.size === previous.size &&
    [...next].every(
      ([name, rows]) =>
        rows.length === previous.get(name)?.length && rows.at(-1) === previous.get(name)?.at(-1),
    )
    ? previous
    : next;
}
export function archive(r: FlightRecord, received: number) {
  const rows = new Map<number, Observation>();
  for (const group of [...r.incidents, r]) {
    for (const s of group.samples) {
      rows.set(s.at, {
        at: s.at,
        received,
        source: group === r ? "Recorder" : "Incident",
        cpu: s.cpu,
        memory: s.memory,
        reachable: s.reachable,
        ports: s.interfaces.length,
        running: s.interfaces.filter((i) => i.running).length,
        gaps: s.gaps.length,
        spacing: r.intervalSeconds * 1000,
      });
    }
  }
  return [...rows.values()];
}
export function timeline(local: Observation[], remote: Observation[]) {
  const unique = new Map<number, Observation>();
  for (const sample of [...local, ...remote]) {
    const existing = unique.get(sample.at);
    unique.set(sample.at, existing ? { ...existing, ...sample } : sample);
  }
  return [...unique.values()].sort((a, b) => a.at - b.at);
}
export function gap(a: Observation, b: Observation) {
  return b.at - a.at > 1.6 * Math.max(a.spacing, b.spacing);
}
export function advice(s: Observation | undefined, prev?: Observation) {
  if (!s) return "No observation here. Check recorder coverage or select another time.";
  if (s.reachable === false)
    return "The management probe failed. Check the management path before diagnosing an outage.";
  if (s.reachable === null) return "Reachability is unknown. Check the device status.";
  if (s.cpu != null && s.cpu >= 85)
    return "CPU reached the 85% review threshold. Compare interface activity and active connections at this time.";
  if (s.memory != null && s.memory >= 85)
    return "Memory use reached 85%. Check resource history and active services.";
  if (prev && prev.cpu != null && s.cpu != null && !gap(prev, s) && s.cpu - prev.cpu >= 15)
    return `CPU rose by ${Math.round(
      s.cpu - prev.cpu,
    )} percentage points. Check concurrent activity in Live Feed.`;
  if (s.cpu == null || s.memory == null)
    return "Partial resource data. Check the recorder and probe status.";
  return "CPU and memory are below the 85% review threshold. Compare adjacent samples for changes.";
}
export function draft(s: Observation | undefined, prev?: Observation) {
  if (!s) return "";
  return [
    "Review this RouterOS observation. Separate facts from hypotheses and suggest read-only checks.",
    `${new Date(s.at).toISOString()} · ${s.source}`,
    `CPU (%) ${s.cpu ?? "unknown"} · Memory (%) ${s.memory ?? "unknown"} · Management reachable ${
      s.reachable ?? "unknown"
    }`,
    `Local rule: ${advice(s, prev)}`,
  ].join("\n");
}
